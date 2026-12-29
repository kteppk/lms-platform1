import {createHmac} from 'node:crypto';

const reply = (body, status = 200) => Response.json(body, {status, headers:{'Cache-Control':'no-store'}});
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function createScheduleReports({db, identify, publicURL, secret}) {
  const origin = new URL(publicURL).origin;
  return async request => {
    if (request.headers.get('Origin') !== origin) return reply({error:'Откройте расписание на сайте платформы.'}, 403);
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply({error:'Некорректный формат сообщения.'}, 415);
    }
    const identity = await identify(request);
    if (!identity) return reply({error:'Войдите в аккаунт, чтобы сообщить об ошибке.'}, 401);
    let input;
    try {
      const raw = await request.text();
      if (raw.length > 4096) return reply({error:'Сообщение слишком длинное.'}, 413);
      input = JSON.parse(raw);
    } catch { return reply({error:'Не удалось прочитать сообщение.'}, 400); }
    const message = typeof input?.message === 'string' ? input.message.trim() : '';
    if (typeof input?.id !== 'string' || !uuid.test(input.id) ||
        typeof input.groupId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.groupId) ||
        !Number.isInteger(input.weekday) || input.weekday < 1 || input.weekday > 7 ||
        message.length < 5 || message.length > 500 || message.includes('\u0000')) {
      return reply({error:'Выберите группу и день недели. Опишите ошибку в 5–500 символах.'}, 400);
    }
    const sourceKey = createHmac('sha256', secret).update('schedule-report:account:' + identity.uid).digest('hex');
    const {error} = await db.rpc('submit_schedule_report', {
      p_request:input.id, p_source:sourceKey, p_group:input.groupId,
      p_weekday:input.weekday, p_message:message
    });
    if (error?.code === 'PT429') return reply({error:error.message}, 429);
    if (error?.code === 'P0002') return reply({error:error.message}, 404);
    if (error?.code === '22023') return reply({error:error.message}, 400);
    if (error) return reply({error:'Не удалось отправить сообщение. Попробуйте ещё раз.'}, 503);
    return reply({data:{sent:true}});
  };
}
