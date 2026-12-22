import { submitEnquiry } from '../services/enquiryService.js';
import { assertAcceptingEnquiries, publicConfig } from '../services/enquirySettingsService.js';

const linkKey = (req) => (typeof req.query.k === 'string' ? req.query.k.slice(0, 64) : undefined);

export const createEnquiry = async (req, res, next) => {
    try {
        await assertAcceptingEnquiries(linkKey(req));
        const key = req.get('Idempotency-Key') ?? undefined;
        await submitEnquiry(req.body, { requestId: key });
        // Safe confirmation only: no lead id, no internal data, no mail status.
        res.status(201).json({ received: true, message: 'Thank you. Your enquiry has been received.' });
    } catch (error) {
        next(error);
    }
};

// What the public page needs to render: heading and whether the form is currently open. Nothing else.
export const getEnquiryConfig = async (req, res, next) => {
    try {
        res.json(await publicConfig(linkKey(req)));
    } catch (error) {
        next(error);
    }
};
