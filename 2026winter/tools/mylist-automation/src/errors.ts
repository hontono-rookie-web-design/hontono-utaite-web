/**
 * 個別の動画登録に関するエラー。
 * このエラーが発生した場合は次の動画の処理を続行できる。
 */
export class VideoRegistrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoRegistrationError";
  }
}