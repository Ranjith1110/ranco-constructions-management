import express from 'express';
import { createEnquiry, getEnquiryConfig } from '../controllers/enquiryController.js';
import { enquiryRateLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

// The only unauthenticated write endpoint. It can create an enquiry lead and nothing else; there is no public read,
// edit, delete or convert route.
router.get('/config', enquiryRateLimiter, getEnquiryConfig);
router.post('/', enquiryRateLimiter, createEnquiry);

export default router;
