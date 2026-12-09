const crypto = require('crypto');

// Секретный ключ (лучше задать в переменных окружения Render как JWT_SECRET)
const SECRET = process.env.JWT_SECRET || 'default_secret_key';

// Хэширование пароля
function hashPassword(password) {
    return crypto
        .createHmac('sha256', SECRET)
        .update(password)
        .digest('hex');
}

// Проверка пароля
function verifyPassword(password, hash) {
    return hashPassword(password) === hash;
}

// Генерация простого токена
function generateToken(payload) {
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = crypto
        .createHmac('sha256', SECRET)
        .update(data)
        .digest('base64url');
    return `${data}.${signature}`;
}

// Проверка токена
function verifyToken(token) {
    if (!token) return null;
    const [data, signature] = token.split('.');
    if (!data || !signature) return null;

    const expectedSignature = crypto
        .createHmac('sha256', SECRET)
        .update(data)
        .digest('base64url');

    if (signature !== expectedSignature) return null;

    try {
        return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    } catch {
        return null;
    }
}

module.exports = {
    hashPassword,
    verifyPassword,
    generateToken,
    verifyToken,
};