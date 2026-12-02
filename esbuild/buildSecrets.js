const fs = require('fs');
const path = require('path');

// Service credentials are injected at build time from the environment or a
// local, untracked `.env` file, so they never live in the repository. Builds
// without them still work without TURN relaying.
const envFile = path.join(__dirname, '../.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const secrets = {
  turnUsername: process.env.JNBOT_TURN_USERNAME ?? '',
  turnCredential: process.env.JNBOT_TURN_CREDENTIAL ?? '',
};

module.exports = { JNBOT_BUILD_SECRETS: JSON.stringify(secrets) };
