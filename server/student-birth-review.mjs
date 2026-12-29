import { appealEmail, reviewScreen } from './account-review-hold.mjs';
import { validBirthDate } from './student-roster.mjs';

export const birthReviewCode = 'auth/roster-birth-confirmation-required';
export const birthReviewTitle = 'Пожалуйста, подтвердите свою дату рождения';
export const isBirthReviewPending = user => user?.needs_roster_birth_check && !user.roster_birth_verified_at;

export function birthReviewPage(attempts, error=null, game=false) {
  const left = 3-attempts;
  const remaining = left===1?'Осталась 1 попытка.':`Осталось ${left} попытки.`;
  const mismatch = 'Дата рождения не совпала с данными реестра.';
  const status = error==='missing' ? 'В реестре не найдена привязка вашего аккаунта. Напишите администрации.'
    : error==='format' ? 'Укажите существующую дату в формате ДД.ММ.ГГГГ.'
    : attempts>0 ? `${mismatch} ${remaining}` : '';
  return reviewScreen(birthReviewTitle, `<p>Укажите дату рождения из документов, которые вы подавали при поступлении в техникум. Сверьте её с паспортом.</p>
    ${status?`<p role="alert">${status}</p>`:''}
    ${error==='missing'?'':`<form action="/auth/confirm-birth${game?'?game=1':''}" method="post" autocomplete="off">
      <label for="birth-date">Дата рождения</label>
      <input id="birth-date" name="birthDate" type="text" placeholder="ДД.ММ.ГГГГ" aria-describedby="birth-format" maxlength="10" required>
      <p id="birth-format">Например, 17.05.2008.</p>
      <button type="submit">Подтвердить дату рождения</button>
    </form>`}
    <p>Если данные в реестре нужно исправить, напишите на <a href="mailto:${appealEmail}">${appealEmail}</a>.</p>
    <form action="/auth/confirm-birth/logout" method="post"><button type="submit">Выйти из аккаунта</button></form>`);
}

export function parseBirthReviewDate(input) {
  if(typeof input!=='string')return null;
  const date=input.trim().replace(/^(\d{2})\.(\d{2})\.(\d{4})$/,'$3-$2-$1');
  return validBirthDate(date)?date:null;
}

export async function confirmRosterBirth(pool, userId, sessionHash, birthDate) {
  const client=await pool.connect();
  try {
    await client.query('begin');
    const {rows:[account]}=await client.query(`select u.needs_roster_birth_check,u.roster_birth_verified_at,
      u.roster_birth_attempts,u.roster_review_frozen_at,r.birth_date::text as roster_birth_date
      from app_auth.sessions s join app_auth.users u on u.id=s.user_id
      left join app_auth.student_roster r on r.account_id=u.id
      where s.token_hash=$1 and u.id=$2 and s.expires_at>now() and not u.disabled for update of u`,[sessionHash,userId]);
    let result;
    if(!account||!isBirthReviewPending(account))result={state:'done'};
    else if(account.roster_review_frozen_at)result={state:'held'};
    else if(!account.roster_birth_date)result={state:'missing'};
    else if(account.roster_birth_date===birthDate){
      await client.query(`update app_auth.users set roster_birth_verified_at=now(),roster_birth_attempts=0,
        token_version=token_version+1 where id=$1`,[userId]);
      await client.query('delete from app_auth.sessions where user_id=$1 and token_hash<>$2',[userId,sessionHash]);
      result={state:'done'};
    }else{
      const attempts=account.roster_birth_attempts+1;
      await client.query(`update app_auth.users set roster_birth_attempts=$2::smallint,
        roster_review_frozen_at=case when $2::smallint=3 then now() else roster_review_frozen_at end where id=$1`,[userId,attempts]);
      result=attempts===3?{state:'held'}:{state:'mismatch',attempts};
    }
    await client.query('commit');
    return result;
  }catch(error){
    await client.query('rollback').catch(()=>{});
    throw error;
  }finally{client.release();}
}
