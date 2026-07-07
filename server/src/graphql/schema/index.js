import baseSchema from './baseSchema.js';
import userSchema from './userSchema.js';
import cinemaSchema from './cinemaSchema.js';

const typeDefs = [
    baseSchema,
    userSchema,
    cinemaSchema,
];

export default typeDefs;