const mongoose = require('mongoose');
const env = require('./env');

/**
 * Connect to MongoDB using the configured MONGO_URI.
 */
async function connectDB() {
  mongoose.set('strictQuery', true);
  await mongoose.connect(env.mongoUri);
  console.log(`[MongoDB] Connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
}

module.exports = { connectDB };
