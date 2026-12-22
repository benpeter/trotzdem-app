// Embedding models inside the gateway, with transformers.js (ONNX Runtime). The Mac app ships the
// default one (bundled: its folder); others come from Hugging Face on first use, if remote allows it, and
// stay in the cache folder, so nothing else has to be installed.
// Long task texts are cut and the batches kept small: whole texts in batches of 16 made the first
// pass over one vault's 1129 example tasks peak at 2.2 GB, cut ones in batches of 8 at 1 GB (2026-12-16).
const CAP = 300;
const BATCH = 8;

function place(env, { cacheDir, bundled, remote = true }) {
  if (cacheDir) env.cacheDir = cacheDir;
  if (bundled) env.localModelPath = bundled;
  env.allowRemoteModels = remote;
}

// Hugging Face is asked only when a file the model needs is missing: transformers.js would otherwise ask on
// every load for an optional one that a model doesn't have (EmbeddingGemma's generation_config.json).
export const downloadedFirst = (load) => load({ local_files_only: true }).catch(() => load({}));

export async function loadTransformers(spec, onProgress = () => {}, where = {}) {
  const { env, pipeline, AutoModel, AutoTokenizer } = await import('@huggingface/transformers');
  place(env, where);
  // Progress over the weights, in percent; the small files (tokenizer, config) come first and would
  // read as 100%.
  const files = new Map();
  const progress_callback = (e) => {
    if (e.status !== 'progress' || !(e.total > 1e6)) return;
    files.set(e.file, [e.loaded, e.total]);
    const [loaded, total] = [...files.values()].reduce(([l, t], [a, b]) => [l + a, t + b], [0, 0]);
    onProgress(Math.floor((loaded / total) * 100));
  };
  let run;
  if (spec.sentenceEmbedding) {
    const [tokenizer, model] = await downloadedFirst(async (options) => [
      await AutoTokenizer.from_pretrained(spec.id, { progress_callback, ...options }),
      await AutoModel.from_pretrained(spec.id, { dtype: spec.dtype, progress_callback, ...options }),
    ]);
    run = async (texts) => (await model(await tokenizer(texts, { padding: true, truncation: true }))).sentence_embedding.tolist();
  } else {
    const extract = await downloadedFirst((options) => pipeline('feature-extraction', spec.id, { dtype: spec.dtype, progress_callback, ...options }));
    run = async (texts) => (await extract(texts, { pooling: spec.pooling, normalize: true })).tolist();
  }
  return async (texts) => {
    const out = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      out.push(...await run(texts.slice(i, i + BATCH).map((t) => spec.prefix + t.slice(0, CAP))));
    }
    return out;
  };
}

// A chat model for short replies (task titles): greedy, a few dozen tokens, one reply at a time.
export async function loadChat(spec, where = {}) {
  const { env, pipeline } = await import('@huggingface/transformers');
  place(env, where);
  const generate = await pipeline('text-generation', spec.id, { dtype: spec.dtype });
  let queue = Promise.resolve();
  const run = async (messages) => (await generate(messages, { max_new_tokens: 40, do_sample: false }))[0].generated_text.at(-1).content;
  return {
    reply: (messages) => {
      const next = queue.then(() => run(messages));
      queue = next.catch(() => {});
      return next;
    },
    dispose: () => generate.dispose(),
  };
}
