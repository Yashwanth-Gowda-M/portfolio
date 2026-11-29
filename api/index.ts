import { logStartupEnvValidation } from '../server/config.js';
import { createApp } from '../server/app.js';

logStartupEnvValidation();
const app = createApp();

export default app;
