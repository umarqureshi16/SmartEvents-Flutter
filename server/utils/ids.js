const mongoose = require('mongoose');
const { BadRequestError } = require('./AppError');

const HEX24 = /^[a-f0-9]{24}$/i;

/**
 * Turns an id from a request, a token or the database into a real ObjectId,
 * or refuses it with 400. Queries built from the result only ever see an id,
 * never an object a client sent, so no query operator can ride along.
 */
function asObjectId(value, message = 'Invalid id.') {
    if (value instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(value.toHexString());
    // Only text is read as an id: an array or object is refused, not coerced.
    if (typeof value !== 'string' || !HEX24.test(value)) throw new BadRequestError(message);
    return new mongoose.Types.ObjectId(String(value));
}

module.exports = { asObjectId };
