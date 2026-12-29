import { Controller, Injectable, MessageEvent, Sse } from '@nestjs/common';
import { interval, map, merge, Observable, Subject } from 'rxjs';

/** Сообщения браузерам: «данные изменились». Сами данные браузер запрашивает обычным путём, с проверкой прав. */
@Injectable()
export class Events {
  readonly stream = new Subject<string>();
  changed(topic: 'rooms' | 'stays' | 'bookings') { this.stream.next(topic); }
}

@Controller('api/events')
export class EventsController {
  constructor(private events: Events) {}

  @Sse()
  listen(): Observable<MessageEvent> {
    return merge(this.events.stream, interval(25_000).pipe(map(() => 'ping'))).pipe(map((data) => ({ data })));
  }
}
