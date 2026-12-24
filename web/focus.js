// Which areas the Focus of the Mac shows.
const listed = (areas) => (areas.length > 2 ? `${areas.slice(0, 2).join(', ')} +${areas.length - 2}` : areas.join(', '));
export const focusLabel = ({ areas, except }) => `Focus: ${except ? 'all but ' : ''}${listed(areas)}`;
