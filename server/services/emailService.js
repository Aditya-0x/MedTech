const nodemailer = require('nodemailer');

let cachedTransporter = null;
let cachedCredKey = null;

/**
 * Reuse a singleton pooled SMTP transporter instead of leaking pools per email.
 */
function getTransporter() {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!user || !pass) return null;

  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim() || 'smtp.gmail.com';
  const parsedPort = Number.parseInt(process.env.SMTP_PORT || '465', 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 465;
  const rawSecure = process.env.SMTP_SECURE;
  const secure =
    rawSecure === undefined || rawSecure === ''
      ? port === 465
      : rawSecure.trim().toLowerCase() === 'true' || rawSecure.trim() === '1';

  const credKey = `${host}:${port}:${secure}:${user}:${pass}`;
  if (!cachedTransporter || cachedCredKey !== credKey) {
    if (cachedTransporter && typeof cachedTransporter.close === 'function') {
      cachedTransporter.close();
    }
    cachedCredKey = credKey;
    cachedTransporter = nodemailer.createTransport({
      host,
      port,
      secure,
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      auth: { user, pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }
  return cachedTransporter;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeader(str) {
  return String(str ?? '').replace(/[\r\n\0]+/g, ' ').trim();
}

const sendWelcomeEmail = async (userEmail, userName) => {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('⚠️ SMTP credentials not configured. Skipping welcome email.');
    return false;
  }

  const safeName = escapeHtml(userName || 'Clinician');
  const mailOptions = {
    from: `"Med-Verify Pro" <${process.env.SMTP_USER}>`,
    to: sanitizeHeader(userEmail),
    subject: 'Welcome to Med-Verify Pro! 🩺',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; line-height: 1.6;">
        <h2 style="color: #00e5cc; border-bottom: 2px solid #f0f0f0; padding-bottom: 10px;">Welcome to Med-Verify Pro, ${safeName}!</h2>
        <p>Thank you for joining our platform. You are now equipped with an AI-powered clinical evidence synthesis engine.</p>
        <p>Start verifying medical claims against PubMed and OpenFDA databases today and earn points for your contributions!</p>
        <br/>
        <p style="border-top: 1px solid #ece8e3; padding-top: 15px; font-size: 0.85em; color: #7d8581;">
          Automated message from Med-Verify Pro.<br/>
          <strong>The Med-Verify Pro Team</strong>
        </p>
      </div>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`✉️ Welcome email sent successfully: ${info.messageId}`);
    return true;
  } catch (error) {
    console.error(`❌ Failed to send welcome email: ${error.message}`);
    throw error;
  }
};

const sendOtpEmail = async (userEmail, otpCode, expiresSeconds = 60) => {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('⚠️ SMTP credentials not configured. Cannot dispatch OTP email.');
    return false;
  }

  const safeOtp = escapeHtml(sanitizeHeader(otpCode));
  const ttlSeconds = Number.isFinite(Number(expiresSeconds)) && Number(expiresSeconds) > 0
    ? Math.round(Number(expiresSeconds))
    : 60;
  const ttlLabel = ttlSeconds === 1 ? '1 second' : `${ttlSeconds} seconds`;
  const textBody = [
    'Med-Verify Pro — Verification Code',
    '',
    'Use this one-time code to finish signing in to your Med-Verify Pro account:',
    '',
    `    ${sanitizeHeader(otpCode)}`,
    '',
    `This code expires in ${ttlLabel} and can only be used once.`,
    'If you did not request this code, you can safely ignore this email.',
    '',
    '— Med-Verify Pro Security',
  ].join('\n');

  const mailOptions = {
    from: `"Med-Verify Pro" <${process.env.SMTP_USER}>`,
    to: sanitizeHeader(userEmail),
    subject: 'Your Med-Verify Pro Verification Code',
    text: textBody,
    html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Med-Verify Pro Verification Code</title>
</head>
<body style="margin:0;padding:0;background-color:#f6f4f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d1b1a;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">
    Your single-use Med-Verify Pro code expires in ${escapeHtml(ttlLabel)}.
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f6f4f1;padding:40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#ffffff;border:1px solid #e5e1dc;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="height:4px;background-color:#006b58;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:32px 36px 0 36px;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="width:32px;height:32px;background-color:#e9f7f3;border:1px solid #c5e8de;border-radius:8px;text-align:center;vertical-align:middle;font-size:16px;font-weight:700;color:#006b58;">&#10003;</td>
                  <td style="padding-left:10px;vertical-align:middle;">
                    <span style="font-size:17px;font-weight:700;letter-spacing:-0.02em;color:#1d1b1a;">Med<span style="color:#006b58;">Verify</span></span>
                    <span style="font-size:12px;font-weight:500;color:#6c7a75;padding-left:6px;">Pro</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 36px 32px 36px;">
              <h1 style="margin:0 0 10px 0;font-size:22px;font-weight:600;letter-spacing:-0.02em;color:#1d1b1a;line-height:1.3;">
                Verify your sign-in
              </h1>
              <p style="margin:0 0 24px 0;font-size:14.5px;line-height:1.6;color:#4a5551;">
                Enter this one-time verification code to continue to your Med-Verify Pro account.
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="center" style="background-color:#f2fbf8;border:1px solid #b8e1d5;border-radius:12px;padding:22px 16px;">
                    <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,Courier,monospace;font-size:34px;font-weight:700;letter-spacing:10px;padding-left:10px;color:#004d40;line-height:1.1;">${safeOtp}</span>
                  </td>
                </tr>
              </table>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:16px;">
                <tr>
                  <td align="center">
                    <span style="display:inline-block;background-color:#fff8ec;border:1px solid #f0dfb8;border-radius:999px;padding:5px 14px;font-size:12px;font-weight:600;color:#8a5a00;">
                      Expires in ${escapeHtml(ttlLabel)} &middot; Single-use code
                    </span>
                  </td>
                </tr>
              </table>
              <p style="margin:24px 0 0 0;font-size:13px;line-height:1.6;color:#6c7a75;">
                If you didn&rsquo;t request this code, you can safely ignore this email. No changes have been made to your account.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 36px 24px 36px;background-color:#faf8f6;border-top:1px solid #ece8e3;">
              <p style="margin:0;font-size:11.5px;line-height:1.5;color:#7d8581;">
                Automated security message from Med-Verify Pro. Never share this code with anyone, including support staff.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`✉️ OTP email sent successfully: ${info.messageId}`);
    return true;
  } catch (error) {
    console.error(`❌ Failed to send OTP email: ${error.message}`);
    throw error;
  }
};

const sendContactEmail = async (name, email, subject, message) => {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('⚠️ SMTP credentials not configured. Cannot dispatch contact email.');
    return false;
  }

  const cleanSubject = sanitizeHeader(subject);
  const cleanEmail = sanitizeHeader(email);
  const safeName = escapeHtml(name);
  const safeEmail = escapeHtml(cleanEmail);
  const safeSubject = escapeHtml(cleanSubject);
  const safeMessage = escapeHtml(message).replace(/\r?\n/g, '<br/>');

  const mailOptions = {
    from: `"Med-Verify Feedback" <${process.env.SMTP_USER}>`,
    to: process.env.SMTP_USER,
    replyTo: cleanEmail,
    subject: `Med-Verify Pro Contact: ${cleanSubject} ✉️`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; line-height: 1.6; border: 1px solid #e0e0e0; border-radius: 8px; padding: 24px; background-color: #fcfcfc;">
        <h2 style="color: #5e35b1; margin-top: 0; border-bottom: 2px solid #f0f0f0; padding-bottom: 10px;">New Contact Submission</h2>
        <p><strong>From:</strong> ${safeName} (&lt;${safeEmail}&gt;)</p>
        <p><strong>Subject:</strong> ${safeSubject}</p>
        <div style="background-color: #f5f3ff; border-left: 4px solid #7c4dff; border-radius: 4px; padding: 16px; margin: 20px 0; font-style: italic;">
          "${safeMessage}"
        </div>
        <br/>
        <p style="border-top: 1px solid #ece8e3; padding-top: 15px; font-size: 0.85em; color: #7d8581;">
          Automated message from Med-Verify Pro Contact Portal.<br/>
          <strong>The Med-Verify Pro Team</strong>
        </p>
      </div>
    `,
  };

  try {
    const info = await transporter.sendMail(mailOptions);
    console.log(`✉️ Contact form email dispatched: ${info.messageId}`);
    return true;
  } catch (error) {
    console.error(`❌ Failed to send contact form email: ${error.message}`);
    throw error;
  }
};

module.exports = {
  sendWelcomeEmail,
  sendOtpEmail,
  sendContactEmail,
};
