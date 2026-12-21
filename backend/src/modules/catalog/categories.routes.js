const router = require('express').Router();
const { createCrudController } = require('../../shared/crudController');
const { mountCrudRoutes } = require('./mountCrudRoutes');
const catService = require('./categoryService');

mountCrudRoutes(router, '/categories', createCrudController(catService), { resource: 'catalog' });

module.exports = router;
