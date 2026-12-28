import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

const loadDist = (relPath) =>
  import(pathToFileURL(path.join(backendRoot, relPath)).href);

const { listAdminRequestsWithDeps } = await loadDist(
  'dist/modules/collectionRequest/adminCollectionRequest.service.js',
);
const { listAdminRequestsQuerySchema } = await loadDist(
  'dist/modules/collectionRequest/adminCollectionRequest.validation.js',
);
const { authorize } = await loadDist('dist/middlewares/auth.js');

function makeRequestDoc({
  requestNumber = 'WST-202612-0001',
  customerId = new mongoose.Types.ObjectId(),
  assignedOperatorId = null,
  requestStatus = 'REQUESTED',
  paymentStatus = 'UNPAID',
  estimatedTotalFee = 300,
  isDemo = false,
} = {}) {
  const categoryId = new mongoose.Types.ObjectId();
  const areaId = new mongoose.Types.ObjectId();
  const now = new Date('2026-12-27T10:00:00.000Z');
  return {
    _id: new mongoose.Types.ObjectId(),
    requestNumber,
    customerId,
    assignedOperatorId,
    isDemo,
    wasteItems: [
      {
        categoryId,
        categoryName: 'Plastic',
        categoryImage: 'https://example.com/plastic.png',
        estimatedWeight: 5,
        pricePerKg: 60,
        estimatedFee: estimatedTotalFee,
        actualWeight: null,
        finalFee: null,
        recyclableWeight: null,
        nonRecyclableWeight: null,
        processingStatus: 'PENDING',
        processingNotes: null,
        recyclingCenter: null,
        processedAt: null,
      },
    ],
    pickupAddress: {
      addressDetails: 'House 12, Road 4, Banani',
      city: 'Dhaka',
      district: 'Dhaka',
      serviceAreaId: areaId,
      serviceAreaName: 'Banani',
    },
    preferredPickupDate: new Date('2026-12-29T00:00:00.000Z'),
    preferredPickupTime: '09:00 AM - 12:00 PM',
    specialInstructions: null,
    description: null,
    wasteImage: null,
    estimatedTotalWeight: 5,
    estimatedTotalFee,
    actualTotalWeight: null,
    finalTotalFee: null,
    collectionProofImage: null,
    collectionNotes: null,
    collectionDate: null,
    rejectionReason: null,
    requestStatus,
    paymentStatus,
    createdAt: now,
    updatedAt: now,
  };
}

function createInMemorySearchDeps({ users = [], requests = [] } = {}) {
  const captured = {
    nameQueries: [],
    findCalls: [],
    countCalls: [],
  };

  function matchesRegex(value, regex) {
    return regex instanceof RegExp ? regex.test(String(value ?? '')) : false;
  }

  function matchesFilter(doc, filter) {
    if (filter.isDemo !== undefined && doc.isDemo !== filter.isDemo) {
      return false;
    }
    if (
      filter.requestStatus !== undefined &&
      doc.requestStatus !== filter.requestStatus
    ) {
      return false;
    }
    if (
      filter.paymentStatus !== undefined &&
      doc.paymentStatus !== filter.paymentStatus
    ) {
      return false;
    }
    if (
      filter.customerId !== undefined &&
      String(doc.customerId) !== String(filter.customerId)
    ) {
      return false;
    }
    if (
      filter.assignedOperatorId !== undefined &&
      String(doc.assignedOperatorId) !== String(filter.assignedOperatorId)
    ) {
      return false;
    }
    if (filter.createdAt) {
      const ts = doc.createdAt.getTime();
      if (filter.createdAt.$gte && ts < filter.createdAt.$gte.getTime()) {
        return false;
      }
      if (filter.createdAt.$lte && ts > filter.createdAt.$lte.getTime()) {
        return false;
      }
    }
    if (Array.isArray(filter.$or)) {
      const matchedOr = filter.$or.some((clause) => {
        if (clause.requestNumber) {
          return matchesRegex(doc.requestNumber, clause.requestNumber);
        }
        if (clause.customerId?.$in) {
          return clause.customerId.$in.some(
            (id) => String(id) === String(doc.customerId),
          );
        }
        return false;
      });
      if (!matchedOr) return false;
    }
    return true;
  }

  const userById = new Map(users.map((u) => [String(u._id), u]));

  const deps = {
    async findCustomerIdsByName(nameRegex, options) {
      captured.nameQueries.push({ nameRegex, options });
      return users
        .filter((u) => {
          if (options.isDemoOnly && u.isDemo !== true) return false;
          return matchesRegex(u.name, nameRegex);
        })
        .map((u) => u._id);
    },
    async findRequests(filter, sortBy, sortDirection, skip, limit) {
      captured.findCalls.push({ filter, sortBy, sortDirection, skip, limit });
      const matching = requests.filter((r) => matchesFilter(r, filter));
      matching.sort((a, b) => {
        const av = a[sortBy] instanceof Date ? a[sortBy].getTime() : a[sortBy];
        const bv = b[sortBy] instanceof Date ? b[sortBy].getTime() : b[sortBy];
        return (av - bv) * sortDirection;
      });
      return matching.slice(skip, skip + limit);
    },
    async countDocuments(filter) {
      captured.countCalls.push(filter);
      return requests.filter((r) => matchesFilter(r, filter)).length;
    },
    async fetchUserSummaries(ids) {
      const map = new Map();
      for (const id of ids) {
        const u = userById.get(String(id));
        if (u) {
          map.set(String(id), {
            id: String(u._id),
            name: u.name,
            email: u.email,
            phone: u.phone ?? null,
          });
        }
      }
      return map;
    },
  };

  return { deps, captured };
}

test('Admin search matches by Request Number and Customer Name (case-insensitive)', async () => {
  const rahimId = new mongoose.Types.ObjectId();
  const karimId = new mongoose.Types.ObjectId();

  const users = [
    { _id: rahimId, name: 'Rahim Uddin', email: 'rahim@example.com', phone: '01711111111', isDemo: false },
    { _id: karimId, name: 'Karim Mia', email: 'karim@example.com', phone: null, isDemo: false },
  ];
  const requests = [
    makeRequestDoc({ requestNumber: 'WST-202612-0001', customerId: rahimId }),
    makeRequestDoc({ requestNumber: 'WST-202612-0002', customerId: karimId }),
  ];

  // Search by customer name ("rahim") matches Rahim's request even though requestNumber lacks "rahim"
  const byNameHarness = createInMemorySearchDeps({ users, requests });
  const parsedByName = listAdminRequestsQuerySchema.parse({ search: '  rahim  ' });
  const byNameRes = await listAdminRequestsWithDeps(parsedByName, {}, byNameHarness.deps);

  assert.equal(byNameRes.data.length, 1);
  assert.equal(byNameRes.data[0].requestNumber, 'WST-202612-0001');
  assert.equal(byNameRes.data[0].customer?.name, 'Rahim Uddin');
  assert.equal(byNameRes.meta.total, 1);

  // Search by request number ("0002") matches Karim's request
  const byNumHarness = createInMemorySearchDeps({ users, requests });
  const parsedByNum = listAdminRequestsQuerySchema.parse({ search: 'wst-202612-0002' });
  const byNumRes = await listAdminRequestsWithDeps(parsedByNum, {}, byNumHarness.deps);

  assert.equal(byNumRes.data.length, 1);
  assert.equal(byNumRes.data[0].requestNumber, 'WST-202612-0002');
  assert.equal(byNumRes.data[0].customer?.name, 'Karim Mia');
});

test('Admin search escapes regex metacharacters and preserves filters, sorting, pagination, and demo scope', async () => {
  const vipId = new mongoose.Types.ObjectId();
  const demoCustomerId = new mongoose.Types.ObjectId();
  const operatorId = new mongoose.Types.ObjectId();

  const users = [
    { _id: vipId, name: 'Tariq+ (VIP).Co', email: 'tariq@example.com', isDemo: false },
    { _id: demoCustomerId, name: 'Demo Tariq+ (VIP).Co', email: 'demo@example.com', isDemo: true },
  ];

  const requests = [
    makeRequestDoc({
      requestNumber: 'WST-202612-0010',
      customerId: vipId,
      assignedOperatorId: operatorId,
      requestStatus: 'APPROVED',
      paymentStatus: 'UNPAID',
      estimatedTotalFee: 200,
      isDemo: false,
    }),
    makeRequestDoc({
      requestNumber: 'WST-202612-0011',
      customerId: vipId,
      assignedOperatorId: operatorId,
      requestStatus: 'APPROVED',
      paymentStatus: 'UNPAID',
      estimatedTotalFee: 500,
      isDemo: false,
    }),
    makeRequestDoc({
      requestNumber: 'WST-202612-0012',
      customerId: vipId,
      assignedOperatorId: operatorId,
      requestStatus: 'COMPLETED',
      paymentStatus: 'PAID',
      estimatedTotalFee: 900,
      isDemo: false,
    }),
    makeRequestDoc({
      requestNumber: 'WST-202612-0013',
      customerId: demoCustomerId,
      assignedOperatorId: operatorId,
      requestStatus: 'APPROVED',
      paymentStatus: 'UNPAID',
      estimatedTotalFee: 400,
      isDemo: true,
    }),
  ];

  const harness = createInMemorySearchDeps({ users, requests });
  const query = listAdminRequestsQuerySchema.parse({
    search: 'Tariq+ (VIP).Co',
    requestStatus: 'APPROVED',
    paymentStatus: 'UNPAID',
    assignedOperatorId: String(operatorId),
    sortBy: 'estimatedTotalFee',
    sortOrder: 'asc',
    page: '2',
    limit: '1',
  });

  const res = await listAdminRequestsWithDeps(query, {}, harness.deps);
  assert.equal(res.meta.total, 3);
  assert.equal(res.meta.totalPages, 3);
  assert.equal(res.meta.page, 2);
  assert.equal(res.data.length, 1);
  // Sorted asc by fee: 200 (p1), 400 (p2), 500 (p3)
  assert.equal(res.data[0].requestNumber, 'WST-202612-0013');

  // Demo isolation limits both user lookup and request results to isDemo: true
  const demoHarness = createInMemorySearchDeps({ users, requests });
  const demoRes = await listAdminRequestsWithDeps(
    listAdminRequestsQuerySchema.parse({ search: 'Tariq+' }),
    { isDemoOnly: true },
    demoHarness.deps,
  );
  assert.equal(demoHarness.captured.nameQueries[0].options.isDemoOnly, true);
  assert.equal(demoRes.meta.total, 1);
  assert.equal(demoRes.data[0].requestNumber, 'WST-202612-0013');
});

test('Admin request search preserves ADMIN-only RBAC authorization', async () => {
  const adminOnly = authorize('ADMIN');

  const operatorErr = await new Promise((resolve) =>
    adminOnly({ user: { role: 'OPERATOR', isActive: true } }, {}, (e) => resolve(e ?? null)),
  );
  assert.equal(operatorErr.statusCode, 403);

  const customerErr = await new Promise((resolve) =>
    adminOnly({ user: { role: 'CUSTOMER', isActive: true } }, {}, (e) => resolve(e ?? null)),
  );
  assert.equal(customerErr.statusCode, 403);

  const adminOk = await new Promise((resolve) =>
    adminOnly({ user: { role: 'ADMIN', isActive: true } }, {}, (e) => resolve(e ?? null)),
  );
  assert.equal(adminOk, null);
});
