import {
  errorMessage,
  jsonResponse,
  readJsonBody,
  RequestBodyTooLargeError,
} from '../../../../backend/http.ts';
import { verifyDonationPayment } from '../../../../backend/services/donations.ts';

export async function POST(request: Request) {
  try {
    const body = await readJsonBody(request);
    return jsonResponse(await verifyDonationPayment(body));
  } catch (error) {
    const status =
      error instanceof RequestBodyTooLargeError
        ? 413
        : error instanceof SyntaxError
          ? 400
          : 400;
    return jsonResponse({ error: errorMessage(error, 'Could not verify payment') }, status);
  }
}
