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

  const credKey = `${user}:${pass}`;
  if (!cachedTransporter || cachedCredKey !== credKey) {
    if (cachedTransporter && typeof cachedTransporter.close === 'function') {
      cachedTransporter.close();
    }
    cachedCredKey = credKey;
    cachedTransporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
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
        <p>Thank you for joining our platform. You are now equipped with an AI-powered clinical synthesis engine built for NBEC 2026.</p>
        <p>Start verifying medical claims against PubMed and OpenFDA databases today and earn points for your contributions!</p>
        <br/>
        <p style="border-top: 1px solid #f0f0f0; padding-top: 15px; font-size: 0.9em; color: #777;">
          Best regards,<br/>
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

const sendOtpEmail = async (userEmail, otpCode) => {
  const transporter = getTransporter();
  if (!transporter) {
    console.warn('⚠️ SMTP credentials not configured. Cannot dispatch OTP email.');
    return false;
  }

  const safeOtp = escapeHtml(sanitizeHeader(otpCode));
  const mailOptions = {
    from: `"Med-Verify Pro Secure" <${process.env.SMTP_USER}>`,
    to: sanitizeHeader(userEmail),
    subject: `Your Med-Verify Pro Security Code: ${sanitizeHeader(otpCode)} 🔐`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; line-height: 1.6; border: 1px solid #e0e0e0; border-radius: 8px; padding: 24px; background-color: #fcfcfc;">
        <h2 style="color: #00bfa6; margin-top: 0;">Med-Verify Pro Verification Code</h2>
        <p>Hello,</p>
        <p>You requested a secure login/registration on Med-Verify Pro. Please enter the following One-Time Password (OTP) to complete your access:</p>
        <div style="background-color: #f0fdfa; border: 1px dashed #00e5cc; border-radius: 6px; padding: 16px; text-align: center; margin: 24px 0;">
          <span style="font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #004d40; font-family: monospace;">${safeOtp}</span>
        </div>
        <p style="font-size: 0.9em; color: #666;">This code is valid for 10 minutes and can only be used once. If you did not initiate this request, you can safely ignore this email.</p>
        <br/>
        <p style="border-top: 1px solid #e0e0e0; padding-top: 15px; font-size: 0.85em; color: #888;">
          Securely dispatched under ABDM &amp; NBEC 2026 guidelines.<br/>
          <strong>The Med-Verify Pro Security Team</strong>
        </p>
      </div>
    `,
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
        <p style="border-top: 1px solid #e0e0e0; padding-top: 15px; font-size: 0.85em; color: #888;">
          Submitted securely via Med-Verify Pro Contact Portal.<br/>
          <strong>Med-Verify Systems Admin</strong>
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
