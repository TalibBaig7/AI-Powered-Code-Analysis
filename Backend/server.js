require('dotenv').config({ quiet: true });
const { createApp } = require('./src/app.js');
const { getConfig } = require('./src/config');

const { port, gemini } = getConfig();

createApp().listen(port, () => {
  console.log(`Server is running on http://localhost:${port} (model: ${gemini.model})`);
});
