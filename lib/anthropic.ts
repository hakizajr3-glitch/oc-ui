/**
 * OpenCode gateway integration for vision (image) messages.
 *
 * The gateway's /v1/chat/completions endpoint strips image_url content parts.
 * Images work through the agent pipeline (chat.send), which is the same path
 * Discord/Telegram/etc use. We invoke the CLI to send, then poll chat.history.
 *
 * Flow: extract images → CLI chat.send → poll chat.history → extract response
 */

import { execFile } from 'child_process'
import type { ApiMessage, ContentPart } from './validation'

export interface OpenCodeAttachment {
  mimeType: string
  content: string // base64
}

/**
 * Check if any message in the array contains image_url content parts.
 */
export function hasImageContent(messages: ApiMessage[]): boolean {
  return messages.some(m => {
    if (typeof m.content === 'string') return false
    return (m.content as ContentPart[]).some(p => p.type === 'image_url')
  })
}

/**
 * Extract all image attachments from messages in OpenCode's format:
 * { mimeType: "image/png", content: "<base64>" }
 */
export function extractImageAttachments(messages: ApiMessage[]): OpenCodeAttachment[] {
  const attachments: OpenCodeAttachment[] = []

  for (const msg of messages) {
    if (typeof msg.content === 'string') continue
    for (const part of msg.content as ContentPart[]) {
      if (part.type === 'image_url') {
        const { mediaType, data } = parseDataUrl(part.image_url.url)
        attachments.push({ mimeType: mediaType, content: data })
      }
    }
  }

  return attachments
}

/**
 * Build a text prompt from the system prompt and conversation messages.
 * Extracts text from content arrays, skips system messages and image parts.
 */
export function buildTextPrompt(systemPrompt: string, messages: ApiMessage[]): string {
  const parts: string[] = []

  if (systemPrompt) {
    parts.push(systemPrompt)
  }

  for (const msg of messages) {
    if (msg.role === 'system') continue

    let text: string
    if (typeof msg.content === 'string') {
      text = msg.content
    } else {
      text = (msg.content as ContentPart[])
        .filter(p => p.type === 'text')
        .map(p => p.text)
        .join('\n')
    }

    if (text) {
      parts.push(`${msg.role}: ${text}`)
    }
  }

  return parts.join('\n\n')
}

/**
 * Run opencode CLI and return stdout, or null on error.
 */
export function execCli(
  bin: string,
  args: string[],
  timeoutMs: number
): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        console.error('execCli error:', err.message)
        if (stderr) console.error('stderr:', stderr)
        resolve(null)
        return
      }
      resolve(stdout)
    })
  })
}

/**
 * Send a vision message through the OpenCode gateway via CLI.
 *
 * Two-step process:
 * 1. `opencode gateway call chat.send` — fires the message (returns immediately)
 * 2. Poll `opencode gateway call chat.history` — wait for the assistant response
 *
 * Images must be resized client-side to fit within the OS argument size limit.
 *
 * Returns the assistant's response text, or null on failure.
 */
export async function sendViaOpenCode(opts: {
  gatewayToken: string
  message: string
  attachments: OpenCodeAttachment[]
  sessionKey?: string
  timeoutMs?: number
}): Promise<string | null> {
  const opencodeBin = process.env.OPENCODE_BIN || 'opencode'
  const sessionKey = opts.sessionKey || 'agent:main:opencode'
  const idempotencyKey = `oc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const timeoutMs = opts.timeoutMs || 60000
  const token = opts.gatewayToken

  // Timestamp before sending — used to identify the new response
  const sendTs = Date.now()

  // Step 1: Send the message via chat.send
  const sendParams = JSON.stringify({
    sessionKey,
    idempotencyKey,
    message: opts.message,
    attachments: opts.attachments,
  })

  const sendResult = await execCli(opencodeBin, [
    'gateway', 'call', 'chat.send',
    '--params', sendParams,
    '--token', token,
    '--json',
  ], 15000)

  if (sendResult === null) {
    return null
  }

  // Verify send was accepted
  try {
    const sendData = JSON.parse(sendResult)
    if (sendData.status !== 'started' && !sendData.runId) {
      console.error('sendViaOpenCode: unexpected send response:', sendResult)
      return null
    }
  } catch {
    console.error('sendViaOpenCode: failed to parse send response:', sendResult)
    return null
  }

  // Step 2: Poll chat.history for the assistant response
  const pollIntervalMs = 2000
  const historyParams = JSON.stringify({ sessionKey })
  const deadline = sendTs + timeoutMs

  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, pollIntervalMs))

    const historyResult = await execCli(opencodeBin, [
      'gateway', 'call', 'chat.history',
      '--params', historyParams,
      '--token', token,
      '--json',
    ], 10000)

    if (!historyResult) continue

    try {
      const history = JSON.parse(historyResult)
      const messages = history.messages || []
      if (messages.length === 0) continue

      const lastMsg = messages[messages.length - 1]

      // Wait for an assistant message that arrived after we sent
      if (lastMsg.role === 'assistant' && lastMsg.timestamp >= sendTs) {
        const content = lastMsg.content
        if (typeof content === 'string') return content
        if (Array.isArray(content)) {
          const textParts = content
            .filter((p: { type: string }) => p.type === 'text')
            .map((p: { text: string }) => p.text)
            .join('\n')
          return textParts || null
        }
      }
    } catch {
      // Parse error — try again next poll
    }
  }

  console.error('sendViaOpenCode: timed out waiting for response')
  return null
}

function parseDataUrl(url: string): { mediaType: string; data: string } {
  if (!url.startsWith('data:')) {
    return { mediaType: 'image/png', data: url }
  }

  const commaIdx = url.indexOf(',')
  if (commaIdx === -1) {
    return { mediaType: 'image/png', data: url }
  }

  const header = url.slice(5, commaIdx)
  const data = url.slice(commaIdx + 1)
  const mediaType = header.split(';')[0] || 'image/png'

  return { mediaType, data }
}
