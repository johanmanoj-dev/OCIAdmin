const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { renderDashboardPage } = require('../views/dashboardView');
const { renderAlphaPage } = require('../views/alphaView');
const nodeManager = require('../services/nodeManager');

const router = express.Router();
const VALID_NODE_ID = /^[a-zA-Z0-9._-]{1,80}$/;

// GET / (Protected) - Default primary local node view
router.get('/', requireAuth, (req, res) => {
    nodeManager.touchDashboardActivity();
    res.send(renderDashboardPage('local'));
});

// GET /alpha (Protected) - Hidden alert recipient routing management page
router.get('/alpha', requireAuth, (req, res) => {
    res.send(renderAlphaPage());
});

// GET /nodes/:nodeId (Protected) - Dedicated route per VM/node
router.get('/nodes/:nodeId', requireAuth, (req, res) => {
    const nodeId = String(req.params.nodeId || '').trim();
    if (!VALID_NODE_ID.test(nodeId)) {
        return res.redirect('/');
    }
    nodeManager.touchDashboardActivity();
    return res.send(renderDashboardPage(nodeId));
});

module.exports = router;
