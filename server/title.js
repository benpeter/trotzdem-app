// Titles for tasks from Slack, from a small chat model in the gateway (local-model.js loadChat). It
// loads on first use and is let go after a while unused, since it takes about 1.1 GB. A capture waits
// for it a while and else takes the message's first words; the first time, the model is downloading.
// Gemma 3 1B wrote 8 of 9 test titles well, in the language asked for; Qwen 2.5 (0.5B, 1.5B) and
// Qwen3 (0.6B, 1.7B) wrote fragments, copied the message or thought aloud (README, Slack).
export const TITLE_MODEL = { id: 'onnx-community/gemma-3-1b-it-ONNX', dtype: 'q4', label: 'Gemma 3 1B', size: '879 MB download' };

export function createTitler({ load, spec = TITLE_MODEL, waitMs = 20_000, idleMs = 10 * 60_000 }) {
  let model = null;
  let idle = null;

  const loaded = () => {
    model ??= load(spec).catch((e) => {
      model = null;
      throw e;
    });
    return model;
  };

  function letGoLater() {
    clearTimeout(idle);
    idle = setTimeout(() => {
      const m = model;
      model = null;
      m?.then((x) => x.dispose()).catch(() => {});
    }, idleMs);
    idle.unref?.();
  }

  async function reply(messages) {
    let wait;
    const late = new Promise((resolve) => {
      wait = setTimeout(resolve, waitMs, null);
      wait.unref?.();
    });
    try {
      const m = await Promise.race([loaded(), late]);
      return m ? await m.reply(messages) : null;
    } catch (e) {
      console.error('titles:', e.message);
      return null;
    } finally {
      clearTimeout(wait);
      letGoLater();
    }
  }

  return { reply };
}
