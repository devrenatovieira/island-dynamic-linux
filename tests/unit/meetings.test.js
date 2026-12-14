import {assert, assertEq} from './assert.js';
import {findMeetingLink, meetingText, minutesUntil, parseEventId, upcomingEvent} from '../../extension/lib/meetings.js';

const ev = (summary, startMin, durMin = 30) => ({
    id: summary, summary,
    date: new Date(startMin * 60e3),
    end: new Date((startMin + durMin) * 60e3),
});

export const tests = {
    'acha links de Meet, Teams e Zoom': () => {
        assertEq(findMeetingLink('Sala: https://meet.google.com/abc-defg-hij.'), 'https://meet.google.com/abc-defg-hij');
        assertEq(findMeetingLink(null, 'Entrar: https://us02web.zoom.us/j/123456?pwd=x)'), 'https://us02web.zoom.us/j/123456?pwd=x');
        assert(findMeetingLink('<a href="https://teams.microsoft.com/l/meetup-join/19%3ameeting_x/0?context=y">')?.startsWith('https://teams.microsoft.com/l/meetup-join/19%3ameeting_x'));
        assertEq(findMeetingLink('Sala 3, prédio B', ''), null);
        assertEq(findMeetingLink('https://example.com/meet.google.com/x'), null);
    },
    'evento dentro da antecedência': () => {
        const events = [ev('Longe', 30), ev('Daily', 5), ev('Depois', 8)];
        assertEq(upcomingEvent(events, 0, 10).summary, 'Daily');
        assertEq(upcomingEvent(events, 0, 4), null);
        // started less than a minute ago still counts, later not
        assertEq(upcomingEvent([ev('Daily', 0)], 30e3, 10).summary, 'Daily');
        assertEq(upcomingEvent([ev('Daily', 0)], 61e3, 10), null);
    },
    'eventos de dia inteiro ficam de fora': () => {
        assertEq(upcomingEvent([ev('Feriado', 5, 24 * 60)], 0, 10), null);
    },
    'texto da pílula': () => {
        assertEq(minutesUntil(5 * 60e3, 0), 5);
        assertEq(minutesUntil(4.2 * 60e3, 0), 5);
        assertEq(minutesUntil(0, 10e3), 0);
        assertEq(meetingText('Daily', 5), 'Daily em 5 min');
        assertEq(meetingText('Daily', 0), 'Daily agora');
        assertEq(meetingText('  ', 3), 'Reunião em 3 min');
    },
    'id do servidor de agenda': () => {
        assertEq(parseEventId('src\nuid-1\n'), {source: 'src', uid: 'uid-1', rid: ''});
        assertEq(parseEventId('src\nuid-1\n20261214T100000Z'), {source: 'src', uid: 'uid-1', rid: '20261214T100000Z'});
        assertEq(parseEventId('lixo'), null);
    },
};
