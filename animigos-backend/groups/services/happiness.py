"""
Servicio para el cálculo del Algoritmo de Felicidad Grupal en Animigos.

Evalúa un anime candidato dentro de una lista compartida y determina
la probabilidad de generar alta satisfacción en todo el grupo.
"""

import math
from typing import List, Dict, Any, Optional

def calculate_happiness_score(
    votes: List[Dict[str, Any]],
    mal_score: Optional[float] = None,
    mal_scored_by: Optional[int] = None,
    title: str = "Anime",
    total_members_count: int = 4,
    episodes_count: int = 24,
    anime_genres: Optional[List[str]] = None,
    anime_year: Optional[int] = None,
    anime_format: Optional[str] = None,
    criteria_data: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    explanations: List[str] = []

    if not votes:
        return {
            "finalScore": 0.0,
            "final_score": 0.0,
            "interestMean": 0.0,
            "interest_mean": 0.0,
            "interestDispersion": 0.0,
            "interest_dispersion": 0.0,
            "dispersionPenalty": 0.0,
            "dispersion_penalty": 0.0,
            "malScoreContribution": 0.0,
            "mal_score_contribution": 0.0,
            "popularityContribution": 0.0,
            "popularity_contribution": 0.0,
            "durationContribution": 0.0,
            "duration_contribution": 0.0,
            "criteriaContribution": 0.0,
            "criteria_contribution": 0.0,
            "criteriaDetails": [],
            "criteria_details": [],
            "quorumPercentage": 0,
            "quorum_percentage": 0,
            "votesCount": 0,
            "votes_count": 0,
            "totalMembers": total_members_count,
            "total_members": total_members_count,
            "explanations": ["Aún no hay votos registrados en el grupo para este anime."],
        }

    # 1. Media de ganas del grupo (InterestMean)
    total_interest = sum(v["interest_score"] for v in votes)
    interest_mean = total_interest / len(votes)

    # 2. Dispersión (Varianza y Desviación Estándar)
    variance = sum((v["interest_score"] - interest_mean) ** 2 for v in votes) / len(votes)
    interest_dispersion = math.sqrt(variance)

    # Factor de penalización por dispersión
    dispersion_penalty = round(interest_dispersion * 0.3, 2)

    # 3. Aporte de la nota externa (MyAnimeList)
    valid_mal_score = float(mal_score) if mal_score and float(mal_score) > 0 else 7.0
    mal_score_contribution = round((valid_mal_score / 10.0) * 1.5, 2)

    # 4. Aporte de popularidad / confianza
    valid_scored_by = mal_scored_by if mal_scored_by and mal_scored_by > 0 else 1000
    raw_popularity_factor = min(math.log10(valid_scored_by) / 6.0, 1.0)
    popularity_contribution = round(raw_popularity_factor * 0.5, 2)

    # 5. Aporte por duración y Criterios configurados de la sala (alteran la nota sin bloquear postulaciones)
    criteria = criteria_data if isinstance(criteria_data, dict) else {}
    criteria_contribution = 0.0
    criteria_details: List[Dict[str, Any]] = []

    def _to_int(val) -> Optional[int]:
        if val is None or val == '':
            return None
        try:
            return int(val)
        except (ValueError, TypeError):
            return None

    def _to_float(val) -> Optional[float]:
        if val is None or val == '':
            return None
        try:
            return float(str(val).replace(',', '.'))
        except (ValueError, TypeError):
            return None

    min_eps = _to_int(criteria.get('min_episodes'))
    max_eps = _to_int(criteria.get('max_episodes'))
    has_custom_duration = min_eps is not None or max_eps is not None

    duration_contribution = 0.0
    if has_custom_duration:
        if episodes_count and episodes_count > 0:
            in_min = min_eps is None or episodes_count >= min_eps
            in_max = max_eps is None or episodes_count <= max_eps
            range_lbl = f"{min_eps or 1}–{max_eps or '∞'} eps"
            if in_min and in_max:
                duration_contribution = 0.4
                criteria_details.append({
                    "label": f"Cumple duración de la sala ({range_lbl})",
                    "delta": 0.4,
                    "matched": True,
                })
            else:
                duration_contribution = -0.35
                criteria_details.append({
                    "label": f"Fuera de duración sugerida ({range_lbl})",
                    "delta": -0.35,
                    "matched": False,
                })
    else:
        if 12 <= episodes_count <= 28:
            duration_contribution = 0.4  # Bonus por maratón ideal
        elif episodes_count > 100:
            duration_contribution = -0.5  # Penalización leve por extensión

    # 5b. Géneros preferidos de la sala
    pref_genres_raw = criteria.get('preferred_genres')
    if isinstance(pref_genres_raw, list):
        pref_genres = [str(g).strip() for g in pref_genres_raw if str(g).strip()]
    elif isinstance(criteria.get('genres'), str) and criteria.get('genres').strip():
        pref_genres = [g.strip() for g in criteria.get('genres').split(',') if g.strip()]
    else:
        pref_genres = []

    if pref_genres:
        anime_genres_norm = {str(g).strip().lower() for g in (anime_genres or []) if g}
        matched_genres = [g for g in pref_genres if g.lower() in anime_genres_norm]
        if matched_genres:
            bonus = 0.5 if len(matched_genres) >= 2 else 0.35
            criteria_contribution += bonus
            criteria_details.append({
                "label": f"Coincide en géneros preferidos ({', '.join(matched_genres[:3])})",
                "delta": bonus,
                "matched": True,
            })
        else:
            criteria_contribution -= 0.25
            criteria_details.append({
                "label": "No coincide con los géneros preferidos de la sala",
                "delta": -0.25,
                "matched": False,
            })

    # 5c. Rango de años de la sala
    min_year = _to_int(criteria.get('min_year'))
    max_year = _to_int(criteria.get('max_year'))
    if (min_year is not None or max_year is not None) and anime_year:
        in_min_y = min_year is None or anime_year >= min_year
        in_max_y = max_year is None or anime_year <= max_year
        y_lbl = f"{min_year or '…'}–{max_year or '…'}"
        if in_min_y and in_max_y:
            criteria_contribution += 0.25
            criteria_details.append({
                "label": f"Dentro del rango de años ({y_lbl})",
                "delta": 0.25,
                "matched": True,
            })
        else:
            criteria_contribution -= 0.25
            criteria_details.append({
                "label": f"Año ({anime_year}) fuera del rango sugerido ({y_lbl})",
                "delta": -0.25,
                "matched": False,
            })

    # 5d. Formato preferido de la sala
    pref_format = str(criteria.get('format') or '').strip()
    if pref_format and pref_format.lower() not in ('cualquiera', 'all', 'todos'):
        afmt = (anime_format or '').strip().lower()
        pfmt = pref_format.lower()
        is_fmt_match = (afmt == pfmt) or (pfmt == 'ova' and afmt in ('ova', 'ona', 'special'))
        if is_fmt_match:
            criteria_contribution += 0.25
            criteria_details.append({
                "label": f"Cumple formato sugerido ({pref_format})",
                "delta": 0.25,
                "matched": True,
            })
        else:
            criteria_contribution -= 0.2
            criteria_details.append({
                "label": f"Formato distinto al sugerido ({pref_format})",
                "delta": -0.2,
                "matched": False,
            })

    # 5e. Nota mínima sugerida (MAL)
    min_mal = _to_float(criteria.get('min_score'))
    if min_mal is not None and min_mal > 0 and mal_score is not None:
        if float(mal_score) >= min_mal:
            criteria_contribution += 0.25
            criteria_details.append({
                "label": f"Supera nota mínima sugerida (≥ {min_mal:.1f})",
                "delta": 0.25,
                "matched": True,
            })
        else:
            criteria_contribution -= 0.3
            criteria_details.append({
                "label": f"Debajo de la nota mínima sugerida ({min_mal:.1f})",
                "delta": -0.3,
                "matched": False,
            })

    criteria_contribution = round(criteria_contribution, 2)

    # 6. Quórum y participación
    votes_count = len(votes)
    total_members = max(votes_count, total_members_count)
    quorum_percentage = round((votes_count / total_members) * 100)

    # 7. Cálculo final sin tope superior (mínimo 0.0) para evitar empates artificiales en 10.0
    raw_score = (
        interest_mean
        - dispersion_penalty
        + mal_score_contribution
        + popularity_contribution
        + duration_contribution
        + criteria_contribution
    )
    final_score = round(max(0.0, raw_score), 2)

    # 8. Explicabilidad en lenguaje natural (consciente del quórum real)
    if votes_count == 1 and total_members > 1:
        explanations.append(
            f'Puntaje preliminar con 1 de {total_members} votos registrados ({round(interest_mean, 1)}/10). '
            f'Faltan más animigos por votar para medir el consenso real del grupo.'
        )
    elif votes_count >= 2 and interest_dispersion <= 1.2 and interest_mean >= 7.0:
        if votes_count >= total_members:
            explanations.append(
                f'¡Consenso alto! Todos los integrantes ({votes_count}/{total_members}) mostraron mucho interés por ver "{title}" y hay muy poca diferencia entre las valoraciones.'
            )
        else:
            explanations.append(
                f'Buen consenso parcial: los {votes_count} de {total_members} animigos que han votado muestran alto interés por "{title}" con poca diferencia entre sí.'
            )
    elif votes_count >= 2 and interest_dispersion > 2.8:
        explanations.append(
            'Existe división en el grupo: mientras algunos integrantes tienen muchas ganas, otros mostraron poco interés.'
        )

    zero_voters = [v.get("voter_name", "Alguien") for v in votes if v["interest_score"] == 0]
    if zero_voters:
        verb = "no tienen ganas" if len(zero_voters) > 1 else "no tiene ganas"
        explanations.append(f"{', '.join(zero_voters)} {verb} de ver este anime (0/10).")

    if mal_score and float(mal_score) >= 8.5 and interest_mean < 6.0:
        explanations.append(
            f"Aunque tiene una excelente calificación global en MyAnimeList ({mal_score}/10), el interés directo del grupo es moderado."
        )

    if not explanations:
        explanations.append(f"Opción equilibrada con un promedio de ganas del grupo de {round(interest_mean, 1)}/10.")

    res = {
        "final_score": final_score,
        "finalScore": final_score,
        "interest_mean": round(interest_mean, 1),
        "interestMean": round(interest_mean, 1),
        "interest_dispersion": round(interest_dispersion, 2),
        "interestDispersion": round(interest_dispersion, 2),
        "dispersion_penalty": dispersion_penalty,
        "dispersionPenalty": dispersion_penalty,
        "mal_score_contribution": mal_score_contribution,
        "malScoreContribution": mal_score_contribution,
        "popularity_contribution": popularity_contribution,
        "popularityContribution": popularity_contribution,
        "duration_contribution": duration_contribution,
        "durationContribution": duration_contribution,
        "criteria_contribution": criteria_contribution,
        "criteriaContribution": criteria_contribution,
        "criteria_details": criteria_details,
        "criteriaDetails": criteria_details,
        "quorum_percentage": quorum_percentage,
        "quorumPercentage": quorum_percentage,
        "votes_count": votes_count,
        "votesCount": votes_count,
        "total_members": total_members,
        "totalMembers": total_members,
        "explanations": explanations,
    }
    return res
