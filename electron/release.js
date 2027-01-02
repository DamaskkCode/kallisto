'use strict';

// Mirvella — источник обновлений (Этап 6).
//
// ЭТО ЕДИНСТВЕННОЕ МЕСТО, где задаётся адрес новых версий.
//
// 1) Автообновление из «О программе» (основной путь):
//    renderer просит главный процесс проверить последний релиз GitHub
//    (LATEST_RELEASE_API), сравнить с app.getVersion(), скачать установщик
//    Mirvella-Setup-<version>.exe и запустить его. Логика — в electron/updates.js,
//    IPC-обработчики — в electron/main.js.
//
// 2) Ссылка на облако (запасной путь, UPDATES_URL):
//    произвольный https-адрес (папка Google Drive и т.п.). Пустая строка —
//    запасная кнопка «Открыть страницу релизов» ведёт на GitHub (RELEASES_PAGE_URL).
//
// Токен доступа GitHub (нужен, пока репозиторий приватный; публичный работает
// без токена). Порядок поиска:
//   1) переменная окружения MIRVELLA_GITHUB_TOKEN (или GITHUB_TOKEN);
//   2) ключ githubToken в %APPDATA%\Mirvella\settings.json.
// Токен в сборку не входит: settings.json — файл профиля пользователя.
module.exports = {
  // Папка Google Drive (или любой https-адрес) как запасной источник:
  //   UPDATES_URL: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'
  UPDATES_URL: '',

  // Репозиторий и адреса GitHub для автообновления.
  REPO: 'DamaskkCode/mirvella',
  LATEST_RELEASE_API: 'https://api.github.com/repos/DamaskkCode/mirvella/releases/latest',
  RELEASES_PAGE_URL: 'https://github.com/DamaskkCode/mirvella/releases'
};