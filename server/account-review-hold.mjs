export const reviewHoldCode = 'auth/roster-review-frozen';

const title = 'Ваш аккаунт временно заморожен';
const explanation = 'Данные вашего аккаунта требуют дополнительной сверки с реестром студентов. Доступ к учебному кабинету приостановлен до завершения проверки.';
export const appealEmail = 'MishelOGO@gmail.com';
export const reviewHoldMessage = `${title}. ${explanation} Для апелляции напишите на ${appealEmail}.`;

export function reviewScreen(title, content, blocked=false) {
  return new Response(`<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · КТЭиП ПК</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f3ea;color:#29353b;font:1rem/1.55 system-ui,sans-serif}
    main{max-width:38rem;margin:1rem;padding:clamp(1.25rem,5vw,2rem);background:#fcfaf4;border:1px solid #99785b;border-top-width:.375rem;border-radius:.5rem;box-sizing:border-box}
    main.blocked{color:#591c17;background:#fce8e6;border-color:#ad3c33}
    h1{font-size:clamp(1.5rem,5vw,2rem);line-height:1.2;margin:0 0 .9rem}
    a{color:inherit;font-weight:700;overflow-wrap:anywhere}
    button{min-height:44px;margin-top:.5rem;padding:.5rem .9rem;border:1px solid currentColor;border-radius:.25rem;background:transparent;color:inherit;font:inherit;cursor:pointer}
    label{display:block;font-weight:700} input{display:block;min-height:44px;margin:.25rem 0 .75rem;padding:0 .5rem;border:1px solid currentColor;border-radius:.25rem;font:inherit;max-width:100%;box-sizing:border-box}
    [role=alert]{color:#912e24;font-weight:700}
    :focus-visible{outline:2px solid #591c17;outline-offset:3px}
  </style>
</head>
<body>
  <main aria-labelledby="review-title"${blocked?' class="blocked"':''}>
    <h1 id="review-title">${title}</h1>
    ${content}
  </main>
</body>
</html>`, {headers:{
    'Cache-Control':'no-store',
    'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'X-Robots-Tag':'noindex',
  }});
}

export function reviewHoldPage(afterBirthCheck=false) {
  const detail = afterBirthCheck ? 'Дата рождения трижды не совпала с данными реестра. Доступ приостановлен до ручной сверки.' : explanation;
  return reviewScreen(title, `<p>${detail}</p>
    <p>Чтобы подать апелляцию, напишите на <a href="mailto:${appealEmail}">${appealEmail}</a>.</p>
    <form action="/auth/review-hold" method="post"><button type="submit">Выйти из аккаунта</button></form>`, true);
}
