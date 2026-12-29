/** Lets user text be searched for literally instead of as a pattern. */
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default escapeRegex;
