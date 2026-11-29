const app = require('./app');
const config = require('./config');
const { sequelize } = require('./models');

async function main() {
  await sequelize.authenticate();
  // creates missing tables, never alters existing ones. Fine for this project;
  // a real deployment would want proper migrations (umzug / sequelize-cli).
  await sequelize.sync();
  app.listen(config.port, () => {
    console.log(`MedCore API listening on :${config.port} (${config.env}, ${config.db.dialect})`);
  });
}

main().catch((e) => {
  console.error('failed to start', e);
  process.exit(1);
});
