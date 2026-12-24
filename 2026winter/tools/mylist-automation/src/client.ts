/**
 * 作成されたマイリスの情報
 */
export interface CreatedMylist {
  id: string;
  name: string;
  isPublic: boolean;
}

/**
 * マイリス操作用の共通インターフェース
 */
export interface MylistClient {
  createMylist(
    name: string,
    isPublic: boolean,
  ): Promise<CreatedMylist>;

  addVideo(
    mylistId: string,
    videoId: string,
  ): Promise<void>;
}