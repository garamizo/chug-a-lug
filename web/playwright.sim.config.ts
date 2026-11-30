import { browserConfig } from './tests/browser-config';
export default browserConfig('sim', process.env.SIM_OFFLINE === '1');
