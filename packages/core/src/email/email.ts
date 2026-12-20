import type {
  ZProblemReportCategory,
  ZProblemReportClientDiagnostics,
  ZProblemReportRecentError,
} from '@liteuni/litekeep-shared/schemas/problem-reports'
import type { Transporter } from 'nodemailer'
import serverConfig from '@liteuni/litekeep-shared/config'
import { escapeHtml } from '@liteuni/litekeep-shared/utils/html-utils'
import { createTransport } from 'nodemailer'
import { withSpan } from '../tracing/tracing'

export function createEmailTransporter(): Transporter | null {
  const smtp = serverConfig.email.smtp
  if (!smtp) {
    return null
  }

  return createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth:
      smtp.user !== undefined && smtp.user.length > 0 && smtp.password !== undefined && smtp.password.length > 0
        ? {
            user: smtp.user,
            pass: smtp.password,
          }
        : undefined,
  })
}

export async function sendVerificationEmail(
  transporter: Transporter,
  email: string,
  name: string,
  verificationUrl: string,
): Promise<void> {
  await withSpan('@liteuni/litekeep-core', 'sendVerificationEmail', async () => {
    await transporter.sendMail({
      from: serverConfig.email.smtp!.from,
      to: email,
      subject: 'Verify your email address',
      html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Welcome to LiteKeep, ${escapeHtml(name)}!</h2>
        <p>Please verify your email address by clicking the link below:</p>
        <a href="${escapeHtml(verificationUrl)}"
           style="display: inline-block; padding: 12px 24px; background-color: #0070f3; color: white; text-decoration: none; border-radius: 5px; margin: 16px 0;">
          Verify Email Address
        </a>
        <p>Or copy and paste this URL into your browser:</p>
        <p style="word-break: break-all; color: #666;">${escapeHtml(verificationUrl)}</p>
        <p>This link will expire in 24 hours.</p>
        <p>If you didn't create an account, you can safely ignore this email.</p>
      </div>
    `,
      text: `
Welcome to LiteKeep, ${name}!

Please verify your email address by visiting this link:
${verificationUrl}

This link will expire in 24 hours.

If you didn't create an account, you can safely ignore this email.
    `.trim(),
    })
  })
}

export async function sendInviteEmail(
  transporter: Transporter,
  email: string,
  token: string,
  inviterName: string,
): Promise<void> {
  await withSpan('@liteuni/litekeep-core', 'sendInviteEmail', async () => {
    const inviteUrl = `${serverConfig.publicUrl}/invite/${encodeURIComponent(token)}`
    await transporter.sendMail({
      from: serverConfig.email.smtp!.from,
      to: email,
      subject: "You've been invited to join LiteKeep",
      html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>You've been invited to join LiteKeep!</h2>
        <p>${escapeHtml(inviterName)} has invited you to join LiteKeep, the bookmark everything app.</p>
        <p>Click the button below to accept your invitation and create your account:</p>
        <a href="${escapeHtml(inviteUrl)}"
           style="display: inline-block; padding: 12px 24px; background-color: #0070f3; color: white; text-decoration: none; border-radius: 5px; margin: 16px 0;">
          Accept Invitation
        </a>
        <p>Or copy and paste this URL into your browser:</p>
        <p style="word-break: break-all; color: #666;">${escapeHtml(inviteUrl)}</p>
        <p>This invitation link will expire in 7 days.</p>
        <p>If you don't want to accept this invitation, you can safely ignore this email.</p>
      </div>
    `,
      text: `
You've been invited to join LiteKeep!

${inviterName} has invited you to join LiteKeep, a powerful bookmarking and content organization platform.

Accept your invitation and create your account by visiting this link:
${inviteUrl}

This invitation link will expire in 7 days.

If you don't want to accept this invitation, you can safely ignore this email.
    `.trim(),
    })
  })
}

export async function sendPasswordResetEmail(
  transporter: Transporter,
  email: string,
  name: string,
  resetUrl: string,
): Promise<void> {
  await withSpan('@liteuni/litekeep-core', 'sendPasswordResetEmail', async () => {
    await transporter.sendMail({
      from: serverConfig.email.smtp!.from,
      to: email,
      subject: 'Reset your password',
      html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>Password Reset Request</h2>
        <p>Hi ${escapeHtml(name)},</p>
        <p>You requested to reset your password for your LiteKeep account. Click the link below to reset your password:</p>
        <a href="${escapeHtml(resetUrl)}"
           style="display: inline-block; padding: 12px 24px; background-color: #0070f3; color: white; text-decoration: none; border-radius: 5px; margin: 16px 0;">
          Reset Password
        </a>
        <p>Or copy and paste this URL into your browser:</p>
        <p style="word-break: break-all; color: #666;">${escapeHtml(resetUrl)}</p>
        <p>This link will expire in 1 hour.</p>
        <p>If you didn't request a password reset, you can safely ignore this email.</p>
      </div>
    `,
      text: `
Password Reset Request

Hi ${name},

You requested to reset your password for your LiteKeep account. Visit this link to reset your password:
${resetUrl}

This link will expire in 1 hour.

If you didn't request a password reset, you can safely ignore this email.
    `.trim(),
    })
  })
}

export async function sendListInvitationEmail(
  transporter: Transporter,
  email: string,
  inviterName: string,
  listName: string,
  listId: string,
): Promise<void> {
  await withSpan('@liteuni/litekeep-core', 'sendListInvitationEmail', async () => {
    const inviteUrl = `${serverConfig.publicUrl}/dashboard/lists?pendingInvitation=${encodeURIComponent(listId)}`
    await transporter.sendMail({
      from: serverConfig.email.smtp!.from,
      to: email,
      subject: `${inviterName} invited you to collaborate on "${listName}"`,
      html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2>List Collaboration Invitation</h2>
        <p>${escapeHtml(inviterName)} has invited you to collaborate on the list <strong>"${escapeHtml(listName)}"</strong> in LiteKeep.</p>
        <p>Click the button below to view and respond to this invitation:</p>
        <a href="${escapeHtml(inviteUrl)}"
           style="display: inline-block; padding: 12px 24px; background-color: #0070f3; color: white; text-decoration: none; border-radius: 5px; margin: 16px 0;">
          View Invitation
        </a>
        <p>Or copy and paste this URL into your browser:</p>
        <p style="word-break: break-all; color: #666;">${escapeHtml(inviteUrl)}</p>
        <p>You can accept or decline this invitation from your LiteKeep dashboard.</p>
      </div>
    `,
      text: `
List Collaboration Invitation

${inviterName} has invited you to collaborate on the list "${listName}" in LiteKeep.

View and respond to this invitation by visiting this link:
${inviteUrl}

You can accept or decline this invitation from your LiteKeep dashboard.
    `.trim(),
    })
  })
}

export interface ProblemReportEmail {
  reportId: string
  category: ZProblemReportCategory
  description: string
  user: {
    id: string
    name: string | null
    email: string | null
    role: string | null
  }
  diagnostics?: ZProblemReportClientDiagnostics
  serverVersion?: string
}

const problemReportCategoryLabels: Record<ZProblemReportCategory, string> = {
  bug: "Something isn't working",
  content: 'Extracted content or crawl looks wrong',
  performance: 'Slow or unresponsive',
  account: 'Account or login issue',
  other: 'Other',
}

function formatProblemReportSections(report: ProblemReportEmail) {
  const { diagnostics } = report
  const rows: { label: string; value: string }[] = [
    { label: 'Report ID', value: report.reportId },
    { label: 'Category', value: problemReportCategoryLabels[report.category] },
    {
      label: 'User',
      value: `${report.user.name ?? 'Unknown'} (${report.user.email ?? 'no email'}) [${report.user.id}]`,
    },
    { label: 'Role', value: report.user.role ?? 'user' },
    { label: 'Server version', value: report.serverVersion ?? 'unknown' },
  ]

  if (diagnostics) {
    const optionalFields: [string, string | undefined][] = [
      ['Page URL', diagnostics.pageUrl],
      ['Browser / UA', diagnostics.userAgent],
      ['Locale / Language', diagnostics.language],
      ['Timezone', diagnostics.timezone],
      ['Viewport', diagnostics.viewport],
      ['Screen', diagnostics.screen],
      [
        'Device pixel ratio',
        diagnostics.devicePixelRatio !== undefined ? String(diagnostics.devicePixelRatio) : undefined,
      ],
      ['Theme', diagnostics.theme],
      ['Online', diagnostics.online !== undefined ? String(diagnostics.online) : undefined],
      ['Client timestamp', diagnostics.clientTimestamp],
    ]
    for (const [label, value] of optionalFields) {
      if (value !== undefined) {
        rows.push({ label, value })
      }
    }
  }

  return {
    rows,
    recentErrors: diagnostics?.recentErrors ?? ([] as ZProblemReportRecentError[]),
  }
}

export function buildProblemReportEmail(report: ProblemReportEmail) {
  const sections = formatProblemReportSections(report)
  const categoryLabel = problemReportCategoryLabels[report.category]
  const firstLine = report.description.split(/\r?\n/)[0].trim().slice(0, 80)
  const subject = `[LiteKeep problem report] ${categoryLabel}: ${firstLine}`

  const errorsHtml =
    sections.recentErrors.length > 0
      ? `<h3>Recent client errors (${sections.recentErrors.length})</h3>
         <ul>${sections.recentErrors
           .map(
             e =>
               `<li><code>[${escapeHtml(e.timestamp)}]</code>${e.source !== undefined && e.source.length > 0 ? ` <strong>${escapeHtml(e.source)}</strong>:` : ''} ${escapeHtml(e.message)}</li>`,
           )
           .join('')}</ul>`
      : ''

  const rowsHtml = sections.rows
    .map(
      r =>
        `<tr><th align="left" style="padding:4px 12px 4px 0;color:#555;vertical-align:top;white-space:nowrap;">${escapeHtml(r.label)}</th><td style="padding:4px 0;word-break:break-word;">${escapeHtml(r.value)}</td></tr>`,
    )
    .join('')

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 720px; margin: 0 auto;">
      <h2>User Problem Report</h2>
      <p style="white-space: pre-wrap; background: #f6f8fa; padding: 12px; border-radius: 6px;">${escapeHtml(report.description)}</p>
      <h3>Context &amp; Diagnostics</h3>
      <table cellpadding="0" cellspacing="0" style="font-size: 13px; border-collapse: collapse;">
        ${rowsHtml}
      </table>
      ${errorsHtml}
    </div>
  `.trim()

  const textParts = [
    'User Problem Report',
    '===================',
    '',
    report.description,
    '',
    'Context & Diagnostics',
    '---------------------',
    ...sections.rows.map(r => `${r.label}: ${r.value}`),
  ]
  if (sections.recentErrors.length > 0) {
    textParts.push(
      '',
      `Recent client errors (${sections.recentErrors.length})`,
      '---------------------',
      ...sections.recentErrors.map(
        e => `[${e.timestamp}]${e.source !== undefined && e.source.length > 0 ? ` ${e.source}:` : ''} ${e.message}`,
      ),
    )
  }

  return {
    subject,
    html,
    text: textParts.join('\n'),
  }
}

export async function sendProblemReportEmail(transporter: Transporter, report: ProblemReportEmail): Promise<void> {
  await withSpan('@liteuni/litekeep-core', 'sendProblemReportEmail', async () => {
    const to = serverConfig.problemReports.email
    if (to === undefined || to.length === 0) {
      throw new Error('PROBLEM_REPORTS_EMAIL is not configured')
    }
    const { subject, html, text } = buildProblemReportEmail(report)
    await transporter.sendMail({
      from: serverConfig.email.smtp!.from,
      to,
      replyTo: report.user.email ?? undefined,
      subject,
      html,
      text,
    })
  })
}
