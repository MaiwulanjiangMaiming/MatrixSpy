module.exports = {
    preset: 'ts-jest',
    testEnvironment: 'node',
    coverageProvider: 'v8',
    roots: ['<rootDir>/src'],
    testMatch: ['**/__tests__/**/*.test.ts'],
    moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
};
