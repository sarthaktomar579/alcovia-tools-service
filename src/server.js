'use strict';

const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 8000;
const { app } = createApp();

app.listen(PORT, () => {
  console.log(`Alcovia tools service listening on http://localhost:${PORT}`);
});
