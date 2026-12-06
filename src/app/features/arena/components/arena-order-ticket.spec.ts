import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTaiga } from '@taiga-ui/core';
import { ArenaOrder, ArenaPaper, ArenaPortfolio } from '../data/arena.models';
import { ArenaOrderTicket, EstimateDraft } from './arena-order-ticket';

const PORTFOLIO: ArenaPortfolio = {
  equityPct: 100,
  cashPct: 100,
  investedPct: 0,
  pnlPct: 0,
  costsPct: 0,
  equityRub: 1_000_000,
  cashRub: 1_000_000,
  positions: {},
};

const SAMPLE_PAPER: ArenaPaper = {
  id: 'P-1',
  label: 'Бумага A',
  sector: 'Финансы',
  candles: [],
  lastPrice: 250,
  changePct: 0,
};

@Component({
  imports: [ArenaOrderTicket],
  template: `
    <app-arena-order-ticket
      [papers]="papers()"
      [selectedPaperId]="selectedPaperId()"
      [portfolio]="portfolio"
      [finished]="false"
      [editingOrder]="editingOrder"
      [step]="step()"
      (estimateRequest)="requests.push($event)"
    />
  `,
})
class HostComponent {
  readonly papers = signal<readonly ArenaPaper[]>([]);
  readonly selectedPaperId = signal('');
  readonly step = signal(0);
  readonly portfolio = PORTFOLIO;
  readonly editingOrder: ArenaOrder | null = null;
  readonly requests: EstimateDraft[] = [];
}

describe('ArenaOrderTicket', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideTaiga()],
    }).compileComponents();
  });

  it('не отправляет estimateRequest, пока список бумаг пуст или бумага не найдена', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const host = fixture.componentInstance;

    expect(host.requests).toEqual([]);

    host.selectedPaperId.set('UNKNOWN');
    fixture.detectChanges();
    expect(host.requests).toEqual([]);

    host.papers.set([SAMPLE_PAPER]);
    host.selectedPaperId.set('P-1');
    fixture.detectChanges();

    expect(host.requests.length).toBe(1);
    expect(host.requests[0]).toEqual(
      expect.objectContaining({
        paperId: 'P-1',
        side: 'buy',
        type: 'market',
      }),
    );
  });
});
