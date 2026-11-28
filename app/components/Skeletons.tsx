/** Banda superior: el titulo es estatico y siempre visible; solo la nota (conteos) es placeholder. */
function BandSkeleton({ title }: { title?: string }) {
  return (
    <section className="band gutter">
      <div className="inner">
        <div className="band-head">
          <div>
            {title ? <h1>{title}</h1> : <span className="sk-line title" aria-hidden="true" />}
            <span className="sk-line note" aria-hidden="true" />
          </div>
        </div>
      </div>
    </section>
  );
}

function BillCardSkeleton() {
  return (
    <div className="bill sk" aria-hidden="true">
      <span className="bill-media sk-block" />
      <span className="bill-body">
        <span className="sk-line w-60" />
        <span className="sk-line amount" />
        <span className="sk-line w-80" />
      </span>
    </div>
  );
}

/** Tarjetas .bill (Cuentas, Historico, Nidito). */
export function BillGridSkeleton({ count = 6, title }: { count?: number; title?: string }) {
  return (
    <div aria-busy="true" aria-label="Cargando">
      <BandSkeleton title={title} />
      <div className="gutter">
        <main className="inner single">
          <div className="bill-grid">
            {Array.from({ length: count }, (_, i) => <BillCardSkeleton key={i} />)}
          </div>
        </main>
      </div>
    </div>
  );
}

/** Lista de compras (Super duper). */
export function ShopListSkeleton({ count = 6, title }: { count?: number; title?: string }) {
  return (
    <div aria-busy="true" aria-label="Cargando">
      <BandSkeleton title={title} />
      <div className="gutter">
        <main className="inner single">
          <section className="panel" aria-hidden="true">
            <ul className="shop-list">
              {Array.from({ length: count }, (_, i) => (
                <li key={i} className="sk-row">
                  <span className="sk-block circle" />
                  <span className="sk-line w-60" />
                </li>
              ))}
            </ul>
          </section>
        </main>
      </div>
    </div>
  );
}

/** Lista de cuentas (Mantenedor). */
export function AccountListSkeleton({ count = 5, title }: { count?: number; title?: string }) {
  return (
    <div aria-busy="true" aria-label="Cargando">
      <BandSkeleton title={title} />
      <div className="gutter">
        <main className="inner single">
          <section className="panel narrow" aria-hidden="true">
            {Array.from({ length: count }, (_, i) => (
              <div key={i} className="sk-account">
                <span className="sk-block switch" />
                <span>
                  <span className="sk-line w-60" />
                </span>
              </div>
            ))}
          </section>
        </main>
      </div>
    </div>
  );
}

/** Carrera de toques (/juego-1): topbar, dos carriles y zona de toque. */
export function TapRaceSkeleton() {
  return (
    <div aria-busy="true" aria-label="Cargando">
      <header className="topbar gutter">
        <div className="inner">
          <span className="icon-btn sk-block" aria-hidden="true" />
          <div className="brand">Carrera de toques</div>
          <span />
        </div>
      </header>
      <BandSkeleton />
      <div className="gutter">
        <main className="inner single race" aria-hidden="true">
          {[0, 1].map(i => (
            <div key={i} className="race-lane">
              <span className="avatar race-avatar sk-block" />
              <span className="race-lane-body">
                <span className="sk-line w-40" />
                <span className="sk-line w-80" />
              </span>
            </div>
          ))}
          <div className="race-pad sk-block" />
        </main>
      </div>
    </div>
  );
}
