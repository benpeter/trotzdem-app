// Two things the Mac tells: someone is back at the desk, and which areas its Focus shows.

// So long the floater says where one stopped, in milliseconds.
export const DESK_MS = 15_000;
// back: { text, where, step } from the gateway. What the floater says, and under it the task.
export const deskLines = (back) => ({ said: back.step ? `First: ${back.where}` : `You were at: ${back.where}`, task: back.text });

const listed = (areas) => (areas.length > 2 ? `${areas.slice(0, 2).join(', ')} +${areas.length - 2}` : areas.join(', '));
export const focusLabel = ({ areas, except }) => `Focus: ${except ? 'all but ' : ''}${listed(areas)}`;
