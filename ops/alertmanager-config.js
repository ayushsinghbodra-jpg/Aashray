#!/usr/bin/env node
// Builds an Alertmanager config from environment variables, so channels are chosen by config and
// no secret is committed. Writes to stdout:
//   node ops/alertmanager-config.js > ops/generated/alertmanager.yml   (the file is git-ignored)
// Channels (any combination): ALERT_WEBHOOK_URL, SLACK_WEBHOOK_URL, ALERT_EMAIL_TO + SMTP_HOST/
// SMTP_FROM/SMTP_USER/SMTP_PASS, PAGERDUTY_ROUTING_KEY, OPSGENIE_API_KEY.
const q = (v) => JSON.stringify(String(v)); // JSON strings are valid YAML scalars
function build(env = process.env) {
  const page = [], ticket = [];
  const receivers = [];
  const add = (name, body, severities) => {
    receivers.push('  - name: ' + name + '\n' + body);
    for (const s of severities) (s === 'page' ? page : ticket).push(name);
  };
  if (env.PAGERDUTY_ROUTING_KEY)
    add('pagerduty', '    pagerduty_configs:\n      - routing_key: ' + q(env.PAGERDUTY_ROUTING_KEY) + '\n        send_resolved: true\n', ['page']);
  if (env.OPSGENIE_API_KEY)
    add('opsgenie', '    opsgenie_configs:\n      - api_key: ' + q(env.OPSGENIE_API_KEY) + '\n        send_resolved: true\n', ['page']);
  if (env.SLACK_WEBHOOK_URL)
    add('slack', '    slack_configs:\n      - api_url: ' + q(env.SLACK_WEBHOOK_URL) + '\n        send_resolved: true\n        title: "{{ .CommonLabels.alertname }} ({{ .Status }})"\n        text: "{{ .CommonAnnotations.summary }} Runbook: {{ .CommonAnnotations.runbook_url }}"\n', ['page', 'ticket']);
  if (env.ALERT_EMAIL_TO) {
    for (const k of ['SMTP_HOST', 'SMTP_FROM']) if (!env[k]) throw Error('ALERT_EMAIL_TO needs ' + k);
    const auth = env.SMTP_USER ? '        auth_username: ' + q(env.SMTP_USER) + '\n        auth_password: ' + q(env.SMTP_PASS || '') + '\n' : '';
    add('email', '    email_configs:\n      - to: ' + q(env.ALERT_EMAIL_TO) + '\n        from: ' + q(env.SMTP_FROM) + '\n        smarthost: ' + q(env.SMTP_HOST) + '\n' + auth + '        send_resolved: true\n', ['page', 'ticket']);
  }
  if (env.ALERT_WEBHOOK_URL)
    add('webhook', '    webhook_configs:\n      - url: ' + q(env.ALERT_WEBHOOK_URL) + '\n        send_resolved: true\n', ['page', 'ticket']);
  if (!receivers.length) throw Error('Set at least one alert channel (see the header of this file).');
  // Page-severity alerts go to every paging channel; tickets to the non-paging ones.
  const routes = [];
  for (const [sev, names] of [['page', page], ['ticket', ticket]])
    names.forEach((name, i) => routes.push('    - matchers: ["severity=\\"' + sev + '\\""]\n      receiver: ' + name + '\n' + (i < names.length - 1 ? '      continue: true\n' : '')));
  const fallback = page[0] || ticket[0];
  return 'route:\n  receiver: ' + fallback + '\n  group_by: [alertname]\n  group_wait: 10s\n  group_interval: 1m\n  repeat_interval: 4h\n  routes:\n' + routes.join('') + 'receivers:\n' + receivers.join('');
}
if (require.main === module) {
  try {
    process.stdout.write(build());
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
module.exports = { build };
