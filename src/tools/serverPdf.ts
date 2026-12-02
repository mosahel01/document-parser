export type ServerPdfToolId =
  | 'unlockPdf'
  | 'protectPdf'
  | 'signPdf'
  | 'repairPdf'
  | 'redactPdf'
  | 'pdfToPowerPoint'

const ENDPOINT_BY_TOOL: Record<ServerPdfToolId, string> = {
  unlockPdf: '/api/pdf/unlock',
  protectPdf: '/api/pdf/protect',
  signPdf: '/api/pdf/sign',
  repairPdf: '/api/pdf/repair',
  redactPdf: '/api/pdf/redact',
  pdfToPowerPoint: '/api/pdf/to-pptx',
}

export async function runServerPdfTool(
  toolId: ServerPdfToolId,
  file: File,
  fields: Record<string, string> = {},
): Promise<Blob> {
  const form = new FormData()
  form.append('file', file, file.name)
  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value)
  }

  let response: Response
  try {
    response = await fetch(ENDPOINT_BY_TOOL[toolId], {
      method: 'POST',
      body: form,
    })
  } catch {
    throw new Error(
      'The processing server could not be reached. These tools need it running — restart the app with “npm run dev”.',
    )
  }

  if (!response.ok) {
    // A 502/503/504 from the dev proxy or a reverse proxy means the API server
    // behind it is down, not that the file is bad. Say that plainly.
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new Error(
        'The processing server is unavailable right now. Restart the app with “npm run dev” and try again.',
      )
    }

    let message = `Server error (${response.status})`
    try {
      const data = (await response.json()) as { error?: string }
      if (data?.error) message = data.error
    } catch {
      // A plain-text proxy response still makes a poor error message, so keep
      // the status fallback instead of showing raw HTML.
    }
    throw new Error(message)
  }

  return response.blob()
}
