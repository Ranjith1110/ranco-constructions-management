import { handler, ip } from '../utils/controllerHelpers.js';
import { HttpError } from '../utils/httpError.js';
import * as service from '../services/companyService.js';
import * as location from '../services/locationService.js';

export const read = handler(async (req, res) => res.json(await service.read(req.user)));
export const update = handler(async (req, res) => res.json(await service.update(req.user, req.body, ip(req))));

export const uploadLogo = handler(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose an image file to upload');
    res.status(201).json(await service.uploadLogo(req.user, req.file, ip(req)));
});
export const removeLogo = handler(async (req, res) => res.json(await service.removeLogo(req.user, ip(req))));
export const logo = handler(async (req, res) => {
    const { stream, size, mime } = await service.openLogo(req.user);
    res.set({ 'Content-Type': mime, 'Content-Length': size, 'Content-Disposition': 'inline; filename="company-logo"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    stream.pipe(res);
});

export const getOffice = handler(async (req, res) => res.json(await location.getOffice(req.user)));
export const saveOffice = handler(async (req, res) => res.json(await location.saveOffice(req.user, req.body, ip(req))));
export const setOfficeStatus = handler(async (req, res) => res.json(await location.setOfficeStatus(req.user, req.body, ip(req))));

export const listSites = handler(async (req, res) => res.json(await location.listSites(req.user, req.query)));
export const getSite = handler(async (req, res) => res.json(await location.getSite(req.user, Number(req.params.projectId))));
export const saveSite = handler(async (req, res) => res.json(await location.saveSite(req.user, Number(req.params.projectId), req.body, ip(req))));
export const setSiteStatus = handler(async (req, res) => res.json(await location.setSiteStatus(req.user, Number(req.params.projectId), req.body, ip(req))));
export const clearSite = handler(async (req, res) => res.json(await location.clearSite(req.user, Number(req.params.projectId), ip(req))));
