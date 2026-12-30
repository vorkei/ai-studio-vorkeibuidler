import { errorKind } from '../shared/errorKind.ts';

type Severity = 'INFO' | 'WARNING' | 'ERROR';
/** Only plain values: a whole error or request could carry a token, an e-mail or what was asked. */
type Fields = Record<string, string | number | boolean | null | undefined>;

/** One record on one line. In production it is JSON that Cloud Logging reads by itself. */
export function log(severity: Severity, message: string, fields?: Fields): void {
  const print = { INFO: console.log, WARNING: console.warn, ERROR: console.error }[severity];
  if (process.env['NODE_ENV'] === 'production') print(JSON.stringify({ ...fields, severity, message }));
  else print(fields ? `${message} ${JSON.stringify(fields)}` : message);
}

/** Logs only the kind of a failure. Messages of foreign services can carry request text, tokens or e-mails. */
export function logError(where: string, err: unknown): void {
  log('ERROR', where, { error: errorKind(err) });
}
