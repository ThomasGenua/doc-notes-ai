import config from './playwright.config';
export default {
  ...config,
  webServer: Array.isArray(config.webServer) ? config.webServer.slice(0, 2).map((server, index) => ({ ...server, ...(index === 0 ? { url: 'http://localhost:55808/ready' } : {}), reuseExistingServer: false, timeout: 120000 })) : config.webServer,
};
