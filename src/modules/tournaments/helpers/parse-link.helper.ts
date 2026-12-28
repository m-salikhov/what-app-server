import type { Question } from "../entities/question.entity";
import type { Tournament } from "../entities/tournament.entity";
import { imageDimensionsFromStream } from "image-dimensions";
import { Pack } from "../Types/GotQuestionsTypes";

function removeTrailingDot(str: string): string {
	if (str.length > 1 && str.endsWith(".")) {
		return str.slice(0, -1);
	}
	return str;
}

function findClosingBracket(str: string, openIndex: number): number {
	if (str[openIndex] !== "{") throw new Error("По индексу start не '{'");

	let depth = 0;
	for (let i = openIndex; i < str.length; i++) {
		if (str[i] === "{") depth++;
		else if (str[i] === "}") {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1; // закрывающая скобка не найдена
}

const gotQuestionLink = "https://gotquestions.online";

export const parseTournamentGotquestions = async (link: string) => {
	try {
		const response = await fetch(link);
		// if (!response.ok) throw new Error(`HTTP ${response.status}`);

		if (!response.ok) {
			if (response.status === 404)
				throw new Error(`Турнир с id ${link.split("/").at(-1)} не существует`);
		}

		const content = await response.text();

		//данные пакета лежат в последнем script, начинаются с "pack":
		const startStr = `\\"pack\\":`;
		const start = content.lastIndexOf(startStr) + 9;
		const end = findClosingBracket(content, start) + 1;

		if (start < 10 || end < 10) throw new Error("Не найден валидный pack");

		const packString = content.slice(start, end);

		const unescaped = JSON.parse(`"${packString}"`);

		const packData: Pack = JSON.parse(unescaped);

		if (packData.type !== "kvrm")
			throw new Error("По ссылке пакет не того типа (Своя игра и т.п.)");

		const { questionsQuantity, toursQuantity } = packData.tours.reduce(
			(acc, tour) => {
				if (tour.number > 0) {
					acc.questionsQuantity += tour.questions.length;
					acc.toursQuantity += 1;
				}
				return acc;
			},

			{ questionsQuantity: 0, toursQuantity: 0 },
		);

		let difficulty = 0;
		if (packData.truedls && packData.truedls.length > 0) {
			difficulty = Math.round(packData.truedls[0] * 10) / 10;
		}

		const editors = packData.editors.map((ed) => {
			return {
				id: ed.personId,
				name: ed.person.name,
			};
		});

		// заглушка на случай отсутствия даты
		let date = new Date("1900-01-01");
		if (packData.startDate) {
			const dateStr = packData.startDate.startsWith("$")
				? packData.startDate.slice(2)
				: packData.startDate;
			const parsedDate = new Date(dateStr);

			if (!Number.isNaN(parsedDate.getTime())) {
				date = parsedDate;
			}
		}

		const questions: Tournament["questions"] = [];

		for (const tour of packData.tours) {
			for (const question of tour.questions) {
				let author = "";
				if (question.authors && question.authors.length > 0) {
					const authorsNames = question.authors.map((author) => author.person.name);
					author = authorsNames.join(", ");
				}

				let answerRatio = "";
				if (packData.teams.length > 0 && question.correctAnswers.length > 0) {
					answerRatio = `${question.correctAnswers[0]}/${packData.teams[0]} · ${Math.round((question.correctAnswers[0] / packData.teams[0]) * 100)}%`;
				}

				let source = [{ id: 1, link: "не указан" }];
				if (question.source) {
					const regex = /(?:^|\\n|\r?\n)\s*\d+[.)]\s*/g;
					const links = question.source
						.split(regex)
						// Убираем лишние пробелы и точки в начале и конце
						.map((item) => item.replace(/^[. ]+|[. ]+$/g, ""))
						.filter((item) => item.length > 0);

					source = links.map((link, i) => ({ id: i, link: link }));
				}

				let add = "";
				if (question.razdatkaPic) {
					add = gotQuestionLink + question.razdatkaPic;
				} else if (question.razdatkaText) {
					add = question.razdatkaText.replace(/\\n/g, "\n");
				}

				const q: Question = {
					id: question.id,
					qNumber: question.number,
					tourNumber: tour.number,
					author,
					add,
					addMetadata: null,
					text: question.text.replace(/\\n/g, "\n"),
					answer: removeTrailingDot(question.answer).replace(/\\n/g, "\n"),
					alterAnswer: removeTrailingDot(question.zachet),
					comment: question.comment.replace(/\\n/g, "\n"),
					type: question.number > 0 ? "regular" : "outside",
					answerRatio,
					source,
				};

				questions.push(q);
			}
		}

		// определение размеров картинок в вопросах
		await Promise.allSettled(
			questions.map(async (question) => {
				if (!question.add.startsWith("http")) return;

				try {
					const { body } = await fetch(question.add);
					if (!body) throw new Error(`No response body: ${question.id} ${question.add}`);

					const dimensions = await imageDimensionsFromStream(body);
					if (!dimensions)
						throw new Error(`Cant determine image dimensions: ${question.id} ${question.add}`);

					question.addMetadata = {
						id: 1,
						type: dimensions.type,
						width: dimensions.width,
						height: dimensions.height,
					};
				} catch (err) {
					console.error(`Ошибка для вопроса ${question.id}:`, err);
				}
			}),
		);

		// сборка турнира
		const tournament: Tournament = {
			id: 0,
			uploader: "",
			uploaderUuid: "",
			title: removeTrailingDot(packData.longTitle || packData.title),
			link,
			date,
			tours: toursQuantity,
			difficulty,
			questionsQuantity,
			dateUpload: new Date(),
			status: "draft",
			editors,
			questions,
		};

		return tournament;
	} catch (err) {
		if (err instanceof Error) {
			// console.error(err);
			console.log(err.name); // "SyntaxError"
			console.log(err.message); // "Unexpected end of JSON input"
		} else {
			console.error(String(err));
		}
		throw err;
	}
};
