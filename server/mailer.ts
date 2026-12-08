export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Development only: prints the email, including any link in it, to the server console. */
export class ConsoleMailer implements Mailer {
  async send(mail: Mail) {
    console.log(`\n[mail] To: ${mail.to}\n[mail] Subject: ${mail.subject}\n${mail.text}\n`);
  }
}

/** Any SMTP provider (SES, Postmark, Mailgun, Gmail app password, ...) via an smtp(s):// URL. */
export class SmtpMailer implements Mailer {
  readonly #url: string;
  readonly #from: string;
  #transport: { sendMail(m: object): Promise<unknown> } | null = null;
  constructor(url: string, from: string) {
    this.#url = url;
    this.#from = from;
  }
  async send(mail: Mail) {
    if (!this.#transport) {
      const { createTransport } = await import('nodemailer');
      this.#transport = createTransport(this.#url);
    }
    await this.#transport.sendMail({ from: this.#from, to: mail.to, subject: mail.subject, text: mail.text });
  }
}

/**
 * SMTP_URL + MAIL_FROM -> real email. With neither, development prints emails to the console;
 * production has no mailer (null), so reset emails can't go out and an error is logged instead.
 */
export function createMailer(env: NodeJS.ProcessEnv = process.env): Mailer | null {
  const url = env.SMTP_URL?.trim();
  if (url) return new SmtpMailer(url, env.MAIL_FROM?.trim() || 'Ruckreation <no-reply@localhost>');
  return env.NODE_ENV === 'production' ? null : new ConsoleMailer();
}
