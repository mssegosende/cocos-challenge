import { Router } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { buildOpenApiDocument } from './openapi';

export function createDocsRouter(): Router {
  const document = buildOpenApiDocument();
  const router = Router();

  // Only here, upgrade-insecure-requests is dropped: over plain http it adds nothing, and a browser that applies it to
  // localhost would request the UI's own files over https and fail. The API routes keep helmet's full policy.
  router.use(helmet.contentSecurityPolicy({ directives: { upgradeInsecureRequests: null } }));
  router.get('/openapi.json', (_request, response) => {
    response.json(document);
  });
  router.use(swaggerUi.serve);
  // validatorUrl null: otherwise the UI asks validator.swagger.io for a badge, sending it our spec's URL.
  router.get('/', swaggerUi.setup(document, { swaggerOptions: { validatorUrl: null } }));

  return router;
}
