/**
 * Import files from places other than the device. Nothing is uploaded: each
 * source is read directly in the browser and handed to the tool as a File.
 */

const MAX_IMPORT_BYTES = 100 * 1024 * 1024

type GoogleTokenClient = {
  requestAccessToken: () => void
}

type GoogleTokenResponse = {
  access_token?: string
  error?: string
  error_description?: string
}

type GoogleAccounts = {
  oauth2: {
    initTokenClient: (config: {
      client_id: string
      scope: string
      callback: (response: GoogleTokenResponse) => void
    }) => GoogleTokenClient
  }
}

type GoogleDoc = {
  id: string
  name?: string
  mimeType?: string
}

type PickerResponse = {
  action: string
  docs?: GoogleDoc[]
}

type PickerBuilder = {
  addView: (view: string) => PickerBuilder
  enableFeature: (feature: string) => PickerBuilder
  setOAuthToken: (token: string) => PickerBuilder
  setDeveloperKey: (key: string) => PickerBuilder
  setCallback: (callback: (response: PickerResponse) => void) => PickerBuilder
  build: () => { setVisible: (visible: boolean) => void }
}

type GooglePicker = {
  PickerBuilder: new () => PickerBuilder
  ViewId: { DOCS: string }
  Feature: { MULTISELECT_ENABLED: string }
  Action: { PICKED: string; CANCEL: string }
}

type Gapi = {
  load: (module: string, callback: () => void) => void
}

type DropboxChooserFile = { url: string; name: string }

type Dropbox = {
  choose: (options: {
    success: (files: DropboxChooserFile[]) => void
    cancel?: () => void
    linkType: 'direct'
    multiselect: boolean
  }) => void
}

type BrowserWithSources = Window & {
  gapi?: Gapi
  Dropbox?: Dropbox
  google?: { accounts?: GoogleAccounts; picker?: GooglePicker }
}

const scriptPromises = new Map<string, Promise<void>>()

function loadScript(
  id: string,
  src: string,
  attributes: Record<string, string> = {},
): Promise<void> {
  const pending = scriptPromises.get(id)
  if (pending) return pending

  const promise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(id)
    if (existing) {
      resolve()
      return
    }

    const script = document.createElement('script')
    script.id = id
    script.src = src
    script.async = true
    for (const [name, value] of Object.entries(attributes)) {
      script.setAttribute(name, value)
    }
    script.onload = () => resolve()
    script.onerror = () =>
      reject(new Error(`Could not load ${src}. Check your connection and try again.`))
    document.head.appendChild(script)
  })

  scriptPromises.set(id, promise)
  return promise
}

function extensionFor(mimeType: string): string {
  if (mimeType.includes('pdf')) return 'pdf'
  if (mimeType.includes('wordprocessingml') || mimeType.includes('msword')) return 'docx'
  if (mimeType.includes('spreadsheetml')) return 'xlsx'
  if (mimeType.includes('presentationml')) return 'pptx'
  if (mimeType.includes('png')) return 'png'
  if (mimeType.includes('jpeg')) return 'jpg'
  if (mimeType.includes('text/plain')) return 'txt'
  return 'bin'
}

function nameFromUrl(raw: string, mimeType: string): string {
  try {
    const parsed = new URL(raw)
    const last = parsed.pathname.split('/').filter(Boolean).pop() ?? ''
    const name = decodeURIComponent(last).replace(/[\\/]/g, '').trim()
    if (name && name !== parsed.hostname) return name
  } catch {
    // The browser's URL parser rejected it; fall through to a safe name.
  }
  return `download.${extensionFor(mimeType)}`
}

function nameFromDisposition(header: string | null): string | null {
  if (!header) return null
  const match = header.match(/filename\*?=(?:UTF-8''|")?([^";]+)/i)
  if (!match?.[1]) return null
  try {
    return decodeURIComponent(match[1]).replace(/[\\/]/g, '').trim() || null
  } catch {
    return match[1].replace(/[\\/]/g, '').trim() || null
  }
}

async function responseToFile(response: Response, name: string): Promise<File> {
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > MAX_IMPORT_BYTES) {
    throw new Error('That file is over 100 MB, which is too large to hold in this tab.')
  }

  const blob = await response.blob()
  if (blob.size > MAX_IMPORT_BYTES) {
    throw new Error('That file is over 100 MB, which is too large to hold in this tab.')
  }

  return new File([blob], name, { type: blob.type || 'application/octet-stream' })
}

/** Read a public URL into a File. The site has to allow cross-origin reads. */
export async function importFromUrl(raw: string): Promise<File[]> {
  const url = raw.trim()
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('Enter a full address starting with http:// or https://.')
  }

  let response: Response
  try {
    response = await fetch(url)
  } catch {
    throw new Error(
      'This browser could not read that address. The site must allow cross-origin requests; the file was not uploaded.',
    )
  }

  if (!response.ok) {
    throw new Error(`That address replied with ${response.status}. Check the link and try again.`)
  }

  const name =
    nameFromDisposition(response.headers.get('content-disposition')) ??
    nameFromUrl(url, response.headers.get('content-type') ?? '')
  return [await responseToFile(response, name)]
}

const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly'

async function googleAccessToken(clientId: string): Promise<string> {
  const google = (window as BrowserWithSources).google
  if (!google?.accounts?.oauth2) {
    throw new Error('Google sign-in could not be started in this browser.')
  }

  return new Promise<string>((resolve, reject) => {
    const client = google.accounts!.oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description || response.error || 'Google sign-in was not completed.',
            ),
          )
          return
        }
        resolve(response.access_token)
      },
    })
    client.requestAccessToken()
  })
}

async function pickGoogleDocs(token: string, apiKey: string): Promise<GoogleDoc[]> {
  const browser = window as BrowserWithSources
  if (!browser.gapi?.load) {
    throw new Error('The Google Drive picker could not be loaded.')
  }

  await new Promise<void>((resolve) => browser.gapi!.load('picker', () => resolve()))

  const picker = browser.google?.picker
  if (!picker) {
    throw new Error('The Google Drive picker could not be loaded.')
  }

  return new Promise<GoogleDoc[]>((resolve, reject) => {
    const builder = new picker.PickerBuilder()
      .addView(picker.ViewId.DOCS)
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(token)
      .setDeveloperKey(apiKey)
      .setCallback((response) => {
        if (response.action === picker.Action.PICKED) resolve(response.docs ?? [])
        if (response.action === picker.Action.CANCEL) resolve([])
      })

    try {
      builder.build().setVisible(true)
    } catch (problem) {
      reject(
        problem instanceof Error
          ? problem
          : new Error('The Google Drive picker could not be opened.'),
      )
    }
  })
}

const GOOGLE_EXPORTS: Record<string, { mime: string; ext: string }> = {
  'application/vnd.google-apps.document': {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: 'docx',
  },
  'application/vnd.google-apps.spreadsheet': {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
  },
  'application/vnd.google-apps.presentation': {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ext: 'pptx',
  },
}

/** Open the Drive picker with OAuth, then download the chosen files directly. */
export async function importFromGoogleDrive(
  clientId: string,
  apiKey: string,
): Promise<File[]> {
  await Promise.all([
    loadScript('google-identity-services', 'https://accounts.google.com/gsi/client'),
    loadScript('google-api', 'https://apis.google.com/js/api.js'),
  ])

  const token = await googleAccessToken(clientId)
  const docs = await pickGoogleDocs(token, apiKey)
  const files: File[] = []

  for (const doc of docs) {
    const exportAs = doc.mimeType ? GOOGLE_EXPORTS[doc.mimeType] : undefined
    const endpoint = exportAs
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}/export?mimeType=${encodeURIComponent(exportAs.mime)}`
      : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}?alt=media`
    const response = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${token}` },
    })

    if (!response.ok) {
      throw new Error(`Could not download “${doc.name ?? 'that file'}” from Google Drive.`)
    }

    const fallback = `${doc.name?.replace(/\.[^.]+$/, '') || 'drive-file'}.${exportAs?.ext ?? extensionFor(response.headers.get('content-type') ?? '')}`
    files.push(await responseToFile(response, fallback))
  }

  return files
}

/** Open Dropbox's Chooser with an app key and fetch the selected files. */
export async function importFromDropbox(appKey: string): Promise<File[]> {
  await loadScript(
    'dropbox-dropins',
    'https://www.dropbox.com/static/api/2/dropins.js',
    { 'data-app-key': appKey },
  )

  const dropbox = (window as BrowserWithSources).Dropbox
  if (!dropbox?.choose) {
    throw new Error('The Dropbox chooser could not be loaded.')
  }

  const chosen = await new Promise<DropboxChooserFile[]>((resolve) => {
    dropbox.choose({
      success: resolve,
      cancel: () => resolve([]),
      linkType: 'direct',
      multiselect: true,
    })
  })

  const files: File[] = []
  for (const item of chosen) {
    let response: Response
    try {
      response = await fetch(item.url)
    } catch {
      throw new Error(`Could not read “${item.name}” from Dropbox in this browser.`)
    }
    if (!response.ok) {
      throw new Error(`Could not download “${item.name}” from Dropbox.`)
    }
    files.push(await responseToFile(response, item.name))
  }

  return files
}

export const sourceSettings = {
  googleClientId: import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID as string | undefined,
  googleApiKey: import.meta.env.VITE_GOOGLE_DRIVE_API_KEY as string | undefined,
  dropboxAppKey: import.meta.env.VITE_DROPBOX_APP_KEY as string | undefined,
}
