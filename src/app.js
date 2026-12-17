'use strict';

const path = require('path');
const express = require('express');
const { DataStore } = require('./store');
const { authenticateCaller } = require('./auth');
const { ToolError, ok, fail } = require('./errors');
const { TOOL_DEFINITIONS } = require('./tools/definitions');
const { TOOL_HANDLERS } = require('./tools/handlers');

function createApp({
  dataDir = path.resolve(__dirname, '..', 'data'),
  actionsLogPath = path.resolve(__dirname, '..', 'actions_log.jsonl'),
} = {}) {
  const store = new DataStore({ dataDir, actionsLogPath });
  const app = express();

  app.use(express.json());

  // Handle malformed JSON bodies cleanly in the standard envelope.
  app.use((err, _req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json(fail('invalid_request', 'Malformed JSON request body.'));
    }
    return next(err);
  });

  app.get('/tools', (_req, res) => {
    res.json({ tools: TOOL_DEFINITIONS });
  });

  app.post('/reset', (_req, res) => {
    store.reset();
    res.json(ok({ reset: true }));
  });

  app.post('/tools/:tool_name', (req, res) => {
    const toolName = req.params.tool_name;
    const handler = Object.prototype.hasOwnProperty.call(TOOL_HANDLERS, toolName)
      ? TOOL_HANDLERS[toolName]
      : null;

    if (!handler) {
      return res
        .status(404)
        .json(fail('not_found', `Unknown tool '${toolName}'. Call GET /tools to see valid tools.`));
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res
        .status(200)
        .json(fail('invalid_request', 'Request body must be a JSON object.'));
    }

    const { caller_id: callerId, role, args = {} } = body;
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      return res.status(200).json(fail('invalid_request', 'args must be a JSON object.'));
    }

    try {
      const caller = authenticateCaller(store, callerId, role);
      const data = handler(store, caller, args);
      return res.status(200).json(ok(data));
    } catch (err) {
      if (err instanceof ToolError) {
        return res.status(200).json(fail(err.code, err.message));
      }
      throw err;
    }
  });

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json(fail('invalid_request', 'Internal server error.'));
  });

  return { app, store };
}

module.exports = { createApp };
