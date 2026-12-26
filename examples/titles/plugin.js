// Titles for Slack tasks from Acme Writer, a made-up app on this Mac (docs/plugins.md). `prompt` is what Trotzdem asks its own model.
export async function title({ ask, prompt }) {
  const [system, ...messages] = prompt;
  const { text } = await ask({
    system: system.content,
    messages: messages.map(({ role, content }) => ({ role, text: content })),
    max_output_tokens: 100,
  });
  return text;
}
