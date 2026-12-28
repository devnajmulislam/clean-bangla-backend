import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const loadDist = (relPath) =>
  import(pathToFileURL(path.join(backendRoot, relPath)).href);

const { default: AppError } = await loadDist('dist/errors/AppError.js');
const { default: app } = await loadDist('dist/app.js');
const { env } = await loadDist('dist/config/env.js');
const { authorize } = await loadDist('dist/middlewares/auth.js');
const { createRateLimiter } = await loadDist('dist/middlewares/rateLimit.js');
const { default: globalErrorHandler } = await loadDist(
  'dist/middlewares/globalErrorHandler.js',
);
const { aiChatSchema } = await loadDist('dist/modules/ai/ai.validation.js');
const {
  createWasteCategorySchema,
  updateWasteCategorySchema,
} = await loadDist('dist/modules/wasteCategory/wasteCategory.validation.js');
const {
  createServiceAreaSchema,
  updateServiceAreaSchema,
} = await loadDist('dist/modules/serviceArea/serviceArea.validation.js');
const {
  createOperatorSchema,
  updateOperatorSchema,
} = await loadDist('dist/modules/operator/operator.validation.js');
const { updateMyProfileSchema } = await loadDist(
  'dist/modules/user/user.validation.js',
);

function invokeMiddleware(middleware, req) {
  return new Promise((resolve) => {
    middleware(req, {}, (err) => resolve(err ?? null));
  });
}

test('RBAC authorize middleware enforces strict role isolation across ADMIN, OPERATOR, and CUSTOMER', async () => {
  const adminOnly = authorize('ADMIN');
  const operatorOnly = authorize('OPERATOR');
  const customerOnly = authorize('CUSTOMER');
  const anyRole = authorize('CUSTOMER', 'OPERATOR', 'ADMIN');

  // Unauthenticated request -> 401
  const missingUserErr = await invokeMiddleware(adminOnly, {});
  assert.ok(missingUserErr instanceof AppError);
  assert.equal(missingUserErr.statusCode, 401);

  // Cross-role rejections -> 403
  const customerAsAdmin = await invokeMiddleware(adminOnly, {
    user: { role: 'CUSTOMER', isActive: true },
  });
  assert.ok(customerAsAdmin instanceof AppError);
  assert.equal(customerAsAdmin.statusCode, 403);

  const customerAsOperator = await invokeMiddleware(operatorOnly, {
    user: { role: 'CUSTOMER', isActive: true },
  });
  assert.ok(customerAsOperator instanceof AppError);
  assert.equal(customerAsOperator.statusCode, 403);

  const operatorAsAdmin = await invokeMiddleware(adminOnly, {
    user: { role: 'OPERATOR', isActive: true },
  });
  assert.ok(operatorAsAdmin instanceof AppError);
  assert.equal(operatorAsAdmin.statusCode, 403);

  const operatorAsCustomer = await invokeMiddleware(customerOnly, {
    user: { role: 'OPERATOR', isActive: true },
  });
  assert.ok(operatorAsCustomer instanceof AppError);
  assert.equal(operatorAsCustomer.statusCode, 403);

  // Valid authorized roles pass cleanly
  assert.equal(
    await invokeMiddleware(adminOnly, {
      user: { role: 'ADMIN', isActive: true },
    }),
    null,
  );
  assert.equal(
    await invokeMiddleware(operatorOnly, {
      user: { role: 'OPERATOR', isActive: true },
    }),
    null,
  );
  assert.equal(
    await invokeMiddleware(anyRole, {
      user: { role: 'CUSTOMER', isActive: true },
    }),
    null,
  );
});

test('createRateLimiter isolates forwarded client IPs and returns 429 when limit exceeded', async () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 2,
    message: 'Too many requests',
  });

  const reqA = { headers: { 'x-vercel-forwarded-for': '203.0.113.10, 10.0.0.1' } };
  const reqB = { headers: { 'x-vercel-forwarded-for': '203.0.113.20' } };

  assert.equal(await invokeMiddleware(limiter, reqA), null);
  assert.equal(await invokeMiddleware(limiter, reqA), null);
  const blocked = await invokeMiddleware(limiter, reqA);
  assert.ok(blocked instanceof AppError);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.message, 'Too many requests');

  // Independent IP bucket remains unaffected
  assert.equal(await invokeMiddleware(limiter, reqB), null);
});

test('globalErrorHandler normalizes operational, validation, cast, duplicate, and unknown errors safely', () => {
  const captureError = (err) => {
    let statusCode = 0;
    let body = null;
    const res = {
      headersSent: false,
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        body = payload;
        return this;
      },
    };
    globalErrorHandler(err, {}, res, () => {});
    return { statusCode, body };
  };

  const op = captureError(new AppError(409, 'Email already registered'));
  assert.equal(op.statusCode, 409);
  assert.equal(op.body.message, 'Email already registered');

  const castErr = new mongoose.Error.CastError('ObjectId', 'bad-id', 'id');
  const cast = captureError(castErr);
  assert.equal(cast.statusCode, 400);
  assert.match(cast.body.message, /Invalid id format/);

  const dup = captureError({ code: 11000 });
  assert.equal(dup.statusCode, 409);
  assert.equal(dup.body.message, 'Duplicate record conflict');

  const badJson = new SyntaxError('Unexpected token');
  badJson.status = 400;
  const syntax = captureError(badJson);
  assert.equal(syntax.statusCode, 400);
  assert.equal(syntax.body.message, 'Invalid JSON payload');
});

test('CRUD and AI workflow validation schemas enforce strict input contracts', () => {
  assert.equal(aiChatSchema.safeParse({ message: '   ' }).success, false);
  assert.equal(
    aiChatSchema.safeParse({
      message: 'Where does clean PET bottle go?',
      history: [{ role: 'user', content: 'Hi' }],
    }).success,
    true,
  );
  assert.equal(
    aiChatSchema.safeParse({ message: 'Valid', extraField: true }).success,
    false,
  );

  assert.equal(
    createWasteCategorySchema.safeParse({
      name: 'Plastic Bottles',
      description: 'Clean recyclable PET containers',
      image: 'https://cdn.example.com/plastic.webp',
      acceptedWaste: ['PET Bottle', 'HDPE'],
      pricePerKg: 25,
    }).success,
    true,
  );
  assert.equal(
    createWasteCategorySchema.safeParse({
      name: 'Plastic Bottles',
      description: 'Clean recyclable PET containers',
      image: 'ftp://cdn.example.com/plastic.webp',
      acceptedWaste: ['PET Bottle'],
      pricePerKg: 25,
    }).success,
    false,
  );
  assert.equal(updateWasteCategorySchema.safeParse({}).success, false);

  assert.equal(
    createServiceAreaSchema.safeParse({
      name: 'Dhanmondi',
      city: 'Dhaka',
      district: 'Dhaka',
    }).success,
    true,
  );
  assert.equal(updateServiceAreaSchema.safeParse({}).success, false);

  const createdOp = createOperatorSchema.safeParse({
    name: 'Karim Mia',
    email: 'Operator.One@Example.COM',
    phone: '+880 1711-000000',
  });
  assert.equal(createdOp.success, true);
  assert.equal(createdOp.data.email, 'operator.one@example.com');
  assert.equal(updateOperatorSchema.safeParse({}).success, false);

  assert.equal(updateMyProfileSchema.safeParse({}).success, false);
  assert.equal(
    updateMyProfileSchema.safeParse({ name: 'Rahim', phone: 'abc' }).success,
    false,
  );
  assert.equal(
    updateMyProfileSchema.safeParse({ name: 'Rahim Uddin', phone: '+8801711223344' })
      .success,
    true,
  );
});

test('Express CORS allows Idempotency-Key header for cross-origin pickup requests while blocking untrusted origins and unauthenticated POSTs', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // Trusted origin preflight requesting Content-Type, Authorization, and Idempotency-Key
    const preflightRes = await fetch(`${baseUrl}/api/v1/collection-requests`, {
      method: 'OPTIONS',
      headers: {
        Origin: env.FRONTEND_URL,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers':
          'authorization,content-type,idempotency-key',
      },
    });
    assert.equal(preflightRes.status, 204);
    assert.equal(
      preflightRes.headers.get('access-control-allow-origin'),
      env.FRONTEND_URL,
    );
    const allowedHeaders = (
      preflightRes.headers.get('access-control-allow-headers') ?? ''
    )
      .toLowerCase()
      .split(',')
      .map((h) => h.trim());
    assert.equal(allowedHeaders.includes('authorization'), true);
    assert.equal(allowedHeaders.includes('content-type'), true);
    assert.equal(allowedHeaders.includes('idempotency-key'), true);

    // Untrusted origin never receives an echoing Access-Control-Allow-Origin header
    const evilPreflight = await fetch(`${baseUrl}/api/v1/collection-requests`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://untrusted.example.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'idempotency-key',
      },
    });
    assert.notEqual(
      evilPreflight.headers.get('access-control-allow-origin'),
      'https://untrusted.example.com',
    );

    // Unauthenticated POST still fails with 401
    const unauthPost = await fetch(`${baseUrl}/api/v1/collection-requests`, {
      method: 'POST',
      headers: {
        Origin: env.FRONTEND_URL,
        'Content-Type': 'application/json',
        'Idempotency-Key': '12345678-abcd-ef01',
      },
      body: JSON.stringify({}),
    });
    assert.equal(unauthPost.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
