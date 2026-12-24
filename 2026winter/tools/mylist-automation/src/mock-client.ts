import type {
  CreatedMylist,
  MylistClient,
} from "./client.js";
import { VideoRegistrationError } from "./errors.js";

interface MockMylist extends CreatedMylist {
  videoIds: string[];
}

/**
 * 実際の通信を行わずにマイリス操作を再現する。
 */
export class MockMylistClient implements MylistClient {
  private readonly mylists = new Map<string, MockMylist>();
  private readonly failedVideoIds: Set<string>;
  private nextId = 1;

  constructor(failedVideoIds: string[] = []) {
    this.failedVideoIds = new Set(failedVideoIds);
  }

  async createMylist(
    name: string,
    isPublic: boolean,
  ): Promise<CreatedMylist> {
    const mylist: MockMylist = {
      id: `mock-${this.nextId++}`,
      name,
      isPublic,
      videoIds: [],
    };

    this.mylists.set(mylist.id, mylist);

    return {
      id: mylist.id,
      name: mylist.name,
      isPublic: mylist.isPublic,
    };
  }

  async addVideo(
    mylistId: string,
    videoId: string,
  ): Promise<void> {
    const mylist = this.mylists.get(mylistId);

    if (!mylist) {
      throw new Error("マイリスが存在しません。");
    }

    if (this.failedVideoIds.has(videoId)) {
      throw new VideoRegistrationError(
        "動画を登録できません。",
      );
    }

    if (mylist.videoIds.includes(videoId)) {
      throw new VideoRegistrationError(
        "動画はすでに登録されています。",
      );
    }

    mylist.videoIds.push(videoId);
  }

  /**
   * テスト用に作成されたマイリスを取得する。
   */
  getMylists(): MockMylist[] {
    return Array.from(this.mylists.values(), (mylist) => ({
      ...mylist,
      videoIds: [...mylist.videoIds],
    }));
  }
}