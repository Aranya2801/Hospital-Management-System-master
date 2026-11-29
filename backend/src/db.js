const { Sequelize } = require('sequelize');
const config = require('./config');

const { db } = config;

const sequelize =
  db.dialect === 'sqlite'
    ? new Sequelize({ dialect: 'sqlite', storage: db.storage, logging: false })
    : new Sequelize(db.name, db.user, db.password, {
        host: db.host,
        port: db.port,
        dialect: 'mysql',
        logging: false,
        pool: { max: 10, min: 0, idle: 10000 },
      });

module.exports = sequelize;
