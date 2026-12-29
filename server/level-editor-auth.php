<?php
declare(strict_types=1);

// Load Composer's autoload.php (firebase/php-jwt) before including this file.
use Firebase\JWT\JWT;
use Firebase\JWT\Key;

const LEVEL_COOKIE = '__Host-lms_level_editor';
const LEVEL_DOMAIN = 'kteppk.ru';
const LEVEL_AUDIENCE = 'kteppk-level-editor';
const LEVEL_ISSUER = 'https://kteppk.ru';

function levelEditorSigningKey(string $secret): string {
    $base = base64_decode($secret, true);
    if ($base === false || strlen($base) < 32) {
        throw new RuntimeException('Invalid LMS signing key');
    }
    return hash_hmac('sha256', 'kteppk-level-editor:v1', $base, true);
}

function levelEditorForbidden(): never {
    http_response_code(403);
    header('Content-Type: application/json; charset=utf-8');
    echo '{"error":"Forbidden"}';
    exit;
}

function levelEditorLmsSession(PDO $db): Closure {
    return static function (string $cookie) use ($db): ?array {
        if (!preg_match('/\A[A-Za-z0-9_-]{43}\z/', $cookie)) return null;
        $query = $db->prepare('
            select u.id as uid, u.email, r.role, s.token_hash as "sessionHash"
            from app_auth.sessions s
            join app_auth.users u on u.id=s.user_id
            join public.account_roles r on r.user_id=u.id
            where s.token_hash=:hash and s.expires_at>now() and not u.disabled
              and u.roster_review_frozen_at is null
              and (not u.needs_roster_birth_check or u.roster_birth_verified_at is not null)
        ');
        $query->execute(['hash' => hash('sha256', $cookie)]);
        return $query->fetch(PDO::FETCH_ASSOC) ?: null;
    };
}

/**
 * $findLiveAdmin reads the real LMS session, restrictions and current role from
 * server storage. Return ['uid', 'sessionHash', 'email', 'role'] keys or null.
 * For editor HTML and GET verify-admin, set $requireJWT=false and issue a cookie.
 * For all JS, models and level APIs, leave $requireJWT=true.
 */
function requireLevelAdmin(callable $findLiveAdmin, string $secret, string $allowlist, bool $requireJWT = true, string $externalEmail = ''): array {
    header('Cache-Control: private, no-store');
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    $read = in_array($_SERVER['REQUEST_METHOD'] ?? '', ['GET', 'HEAD'], true);
    $fetchSite = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
    if (($_SERVER['HTTP_HOST'] ?? '') !== LEVEL_DOMAIN ||
        ($origin !== '' && $origin !== LEVEL_ISSUER) ||
        (!$read && ($origin !== LEVEL_ISSUER || !in_array($fetchSite, ['', 'same-origin'], true)))) {
        levelEditorForbidden();
    }
    $session = $_COOKIE['__Host-lms_session'] ?? null;
    $admin = is_string($session) ? $findLiveAdmin($session) : null;
    $email = strtolower($admin['email'] ?? '');
    $approved = preg_split('/[\s,;]+/', strtolower($allowlist), -1, PREG_SPLIT_NO_EMPTY);
    $exception = strtolower(trim($externalEmail));
    $allowed = (str_ends_with($email, '@' . LEVEL_DOMAIN) && in_array($email, $approved, true)) ||
        ($exception !== '' && filter_var($exception, FILTER_VALIDATE_EMAIL) && !str_ends_with($exception, '@' . LEVEL_DOMAIN) && $email === $exception);
    if (($admin['role'] ?? '') !== 'admin' || !filter_var($email, FILTER_VALIDATE_EMAIL) ||
        !$allowed) {
        levelEditorForbidden();
    }
    if ($requireJWT) {
        try {
            $token = $_COOKIE[LEVEL_COOKIE] ?? '';
            if (!is_string($token) || strlen($token) > 2048) levelEditorForbidden();
            $claims = JWT::decode($token, new Key(levelEditorSigningKey($secret), 'HS256'));
            if (($claims->iss ?? '') !== LEVEL_ISSUER || ($claims->aud ?? '') !== LEVEL_AUDIENCE ||
                ($claims->sub ?? '') !== $admin['uid'] || !is_int($claims->iat ?? null) ||
                !is_int($claims->exp ?? null) || $claims->iat > time() || time() - $claims->iat > 300 ||
                $claims->exp <= time() || !is_string($claims->sid ?? null) ||
                !hash_equals($admin['sessionHash'], $claims->sid)) levelEditorForbidden();
        } catch (Throwable) { levelEditorForbidden(); }
    }
    return $admin;
}

function issueLevelEditorCookie(array $admin, string $secret): void {
    $now = time();
    $token = JWT::encode([
        'iss' => LEVEL_ISSUER, 'aud' => LEVEL_AUDIENCE, 'sub' => $admin['uid'],
        'sid' => $admin['sessionHash'], 'iat' => $now, 'exp' => $now + 300,
    ], levelEditorSigningKey($secret), 'HS256');
    setcookie(LEVEL_COOKIE, $token, [
        'expires' => $now + 300, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict',
    ]);
}
