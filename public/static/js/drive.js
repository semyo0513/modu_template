// Google Drive Picker integration (optional – requires GOOGLE_CLIENT_ID / GOOGLE_API_KEY / GOOGLE_APP_ID).
const loadScript = (src) => new Promise((resolve, reject) => {
  if (document.querySelector(`script[src="${src}"]`)) return resolve();
  const s = document.createElement('script');
  s.src = src; s.async = true; s.onload = resolve; s.onerror = () => reject(new Error('구글 스크립트를 불러오지 못했습니다.'));
  document.head.appendChild(s);
});

let tokenClient = null;
let accessToken = null;
let tokenExpiry = 0;

async function getToken(clientId) {
  await loadScript('https://accounts.google.com/gsi/client');
  if (accessToken && Date.now() < tokenExpiry - 60_000) return accessToken;
  return new Promise((resolve, reject) => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (resp) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        accessToken = resp.access_token;
        tokenExpiry = Date.now() + (resp.expires_in || 3600) * 1000;
        resolve(accessToken);
      },
      error_callback: (e) => reject(new Error(e && e.message ? e.message : '구글 로그인이 취소되었습니다.')),
    });
    tokenClient.requestAccessToken({ prompt: accessToken ? '' : 'consent' });
  });
}

/** Opens the Google Picker. Resolves to { fileId, name, accessToken } or null if cancelled. */
export async function pickFromDrive(cfg) {
  const token = await getToken(cfg.clientId);
  await loadScript('https://apis.google.com/js/api.js');
  await new Promise((resolve) => gapi.load('picker', resolve));
  return new Promise((resolve) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setMimeTypes('application/pdf,image/png,image/jpeg,image/webp,application/vnd.google-apps.document,application/vnd.google-apps.presentation')
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false);
    const builder = new google.picker.PickerBuilder()
      .addView(view)
      .addView(new google.picker.DocsUploadView())
      .setOAuthToken(token)
      .setDeveloperKey(cfg.apiKey)
      .setLocale('ko')
      .setTitle('서식으로 사용할 파일 선택')
      .setCallback((data) => {
        const action = data[google.picker.Response.ACTION];
        if (action === google.picker.Action.PICKED) {
          const doc = data[google.picker.Response.DOCUMENTS][0];
          resolve({ fileId: doc[google.picker.Document.ID], name: doc[google.picker.Document.NAME], accessToken: token });
        } else if (action === google.picker.Action.CANCEL) {
          resolve(null);
        }
      });
    if (cfg.appId) builder.setAppId(cfg.appId);
    builder.build().setVisible(true);
  });
}
