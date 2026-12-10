import API_BASE_URL from '../../apiConfig';

// Stored paths start with /api/v1; point them at the configured API.
export const resolveImage = (src) => (src && src.startsWith('/api/v1/') ? API_BASE_URL + src.slice('/api/v1'.length) : src);
