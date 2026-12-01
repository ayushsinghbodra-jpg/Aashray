const assert = require('node:assert/strict');
const csrfOf = (html) => (/name="_csrf" value="([a-f0-9]{64})"/.exec(html) || [])[1];
class Client {
  constructor(base) { this.base = base; this.jar = new Map(); }
  async req(path, { method = 'GET', form, body, headers = {} } = {}) {
    const res = await fetch(this.base + path, {
      method, redirect: 'manual',
      headers: { cookie: [...this.jar].map(([k, v]) => k + '=' + v).join('; '), ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers },
      body: body || (form ? new URLSearchParams(form).toString() : undefined),
    });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); this.jar.set(kv.slice(0, i), kv.slice(i + 1)); }
    return { status: res.status, headers: res.headers, text: await res.text(), location: res.headers.get('location') };
  }
  async csrf(path = '/auth/login') { return csrfOf((await this.req(path)).text); }
  async post(path, form = {}, csrfFrom) { return this.req(path, { method: 'POST', form: { _csrf: await this.csrf(csrfFrom), ...form } }); }
  async login(email, password) {
    const r = await this.post('/auth/login', { email, password });
    assert.equal(r.status, 303, 'login failed for ' + email);
  }
}
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
module.exports = { Client, csrfOf, day };
