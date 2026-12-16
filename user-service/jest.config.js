/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  // src/ uses tsconfig "baseUrl": "src" for some imports
  moduleDirectories: ['node_modules', 'src'],
  // mongodb-memory-server may download a mongod binary on first run
  testTimeout: 30000,
};
