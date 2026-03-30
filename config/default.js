module.exports = {
  PORT: process.env.PORT || 3715,
  JWT_SECRET: process.env.JWT_SECRET || 'spark-pos-secret-2026',
  JWT_EXPIRES: '12h',
  API_URL: process.env.API_URL || 'http://127.0.0.1:3715'
};
