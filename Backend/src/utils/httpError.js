/**
 * An error whose message is safe to show to the client.
 */
class HttpError extends Error {
  constructor(status, code, message, { headers } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.headers = headers;
    this.expose = true;
  }
}

module.exports = { HttpError };
