declare const Deno: {
  env: { get(name: string): string | undefined };
};

// Call only after checking that the recipient opted in to this type of SMS.
export async function sendTwilioSms(to: string, body: string): Promise<string> {
  if (!/^\+[1-9]\d{1,14}$/.test(to) || !body.trim()) {
    throw new Error('SMS requires an E.164 phone number and a message body.');
  }

  const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID') ?? '';
  const apiKeySid = Deno.env.get('TWILIO_API_KEY_SID') ?? '';
  const apiKeySecret = Deno.env.get('TWILIO_API_KEY_SECRET');
  const messagingServiceSid = Deno.env.get('TWILIO_MESSAGING_SERVICE_SID') ?? '';

  if (
    !/^AC[0-9a-f]{32}$/i.test(accountSid) ||
    !/^SK[0-9a-f]{32}$/i.test(apiKeySid) ||
    !apiKeySecret ||
    !/^MG[0-9a-f]{32}$/i.test(messagingServiceSid)
  ) {
    throw new Error('Twilio SMS configuration is missing or invalid.');
  }

  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${apiKeySid}:${apiKeySecret}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        To: to,
        Body: body,
        MessagingServiceSid: messagingServiceSid,
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );

  const result = (await response.json().catch(() => null)) as {
    sid?: unknown;
    code?: unknown;
  } | null;
  if (!response.ok) {
    const code = typeof result?.code === 'number' ? `, code ${result.code}` : '';
    throw new Error(`Twilio rejected the SMS request (HTTP ${response.status}${code}).`);
  }
  if (typeof result?.sid !== 'string' || !/^SM[0-9a-f]{32}$/i.test(result.sid)) {
    throw new Error('Twilio did not return an SMS message SID.');
  }
  return result.sid;
}
