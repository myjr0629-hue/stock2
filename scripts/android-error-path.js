// Capacitor copies the same server configuration to both platforms, including on
// an untargeted cap sync. Only the Android bundle handles the recovery page.
if (process.env.CAPACITOR_PLATFORM_NAME === 'android') {
  const fs = require('node:fs');
  const file = 'android/app/src/main/assets/capacitor.config.json';
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  config.server.errorPath = 'index.html';
  fs.writeFileSync(file, JSON.stringify(config, null, '\t') + '\n');
}
