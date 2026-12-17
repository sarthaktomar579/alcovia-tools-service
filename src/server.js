'use strict';

const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 8000;
const { app } = createApp();

const server = app.listen(PORT, () => {
  console.log(`Alcovia tools service listening on http://localhost:${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
