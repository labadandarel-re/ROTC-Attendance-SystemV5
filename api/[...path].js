import { proxyPhpApi } from '../vercel-lib/proxy.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  return proxyPhpApi(req, res);
}
