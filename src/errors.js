'use strict';

const VALID_ERROR_CODES = new Set([
  'forbidden',
  'not_found',
  'invalid_request',
  'needs_clarification',
]);

class ToolError extends Error {
  /**
   * Represents a structured tool failure returned in the standard response envelope.
   * @param {'forbidden'|'not_found'|'invalid_request'|'needs_clarification'} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    if (!VALID_ERROR_CODES.has(code)) {
      throw new Error(`Invalid ToolError code: ${code}`);
    }
    this.name = 'ToolError';
    this.code = code;
  }
}

function ok(data) {
  return { ok: true, data };
}

function fail(code, message) {
  return { ok: false, error: { code, message } };
}

module.exports = {
  ToolError,
  ok,
  fail,
};
