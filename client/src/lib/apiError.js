// DX7: single reader for API error responses. The server envelope is
// { error: { code, message, details?, requestId? } }; legacy handlers also
// produced a bare { error: 'string' }. This helper accepts every shape so
// UI code never has to know which one it is looking at.
export const getApiErrorMessage = (err, fallback = 'Something went wrong.') => {
  const data = err?.response?.data;
  if (data && typeof data === 'object' && data.error) {
    if (typeof data.error === 'string') return data.error;
    if (typeof data.error.message === 'string') return data.error.message;
    if (typeof data.error.code === 'string') return data.error.code;
  }
  if (data && typeof data === 'object' && typeof data.message === 'string') return data.message;
  return fallback;
};

// Machine-readable companion to getApiErrorMessage for the same
// { error: { code, message } } envelope (legacy string errors yield '').
export const getApiErrorCode = (err, fallback = '') => {
  const data = err?.response?.data;
  if (data && typeof data === 'object' && data.error && typeof data.error === 'object') {
    if (typeof data.error.code === 'string') return data.error.code;
  }
  return fallback;
};

export default getApiErrorMessage;
