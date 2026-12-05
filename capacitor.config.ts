const config = {
  appId: 'com.chainedchaos.game',
  appName: 'Chained Chaos',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#0F172A',
  },
  ios: {
    contentInset: 'always',
    backgroundColor: '#0F172A',
  },
};

export default config;
